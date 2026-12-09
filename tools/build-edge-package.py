"""
打出可上传 Microsoft Edge Add-ons 的 zip
    python tools/build-edge-package.py

只做三件事，每件都打印出来，方便核对：
  1) 挑出运行时需要的文件（不含 tools/ docs/ store/ README 等开发产物）
  2) 规范化 manifest：剥离 Chrome 专有键（minimum_chrome_version / update_url），
     这两个键在 Edge 侧没有意义，留着只会给审核添噪声
  3) 自检：清单可解析、版本号形态、必需文件存在、包体积，然后写 dist/*.zip
"""
import io
import json
import os
import re
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 运行时清单：只列真正要进包的东西，避免把测试脚本、截图、文档一起传上去
RUNTIME_FILES = [
    'manifest.json',
    'background.js',
    'icons/icon16.png',
    'icons/icon48.png',
    'icons/icon128.png',
    'src/reader.html',
    'src/reader.css',
    'src/markdown.css',
    'src/reader.js',
    'src/store.js',
    'src/md-renderer.js',
    'src/mermaid-setup.js',
    'src/md-page.js',
    'src/md-page.css',
    'src/offscreen.html',
    'src/offscreen.js',
    'vendor/mermaid.min.js',
    'vendor/LICENSE-mermaid.txt',
    'vendor/NOTICE.md',
]

# Edge 侧无意义的 Chrome 专有键
DROP_KEYS = ['minimum_chrome_version', 'update_url']


def fail(msg):
    print('  \u2717 ' + msg)
    return False


def main():
    problems = 0
    manifest_path = os.path.join(ROOT, 'manifest.json')
    with io.open(manifest_path, encoding='utf-8') as f:
        manifest = json.load(f)

    print('[1] 规范化 manifest')
    dropped = []
    for k in DROP_KEYS:
        if k in manifest:
            manifest.pop(k)
            dropped.append(k)
    print('  剥离 Chrome 专有键：' + (', '.join(dropped) if dropped else '无'))

    name = manifest.get('name', '')
    desc = manifest.get('description', '')
    version = manifest.get('version', '')
    if not name:
        problems += 1
        fail('manifest 缺少 name')
    if not desc:
        problems += 1
        fail('manifest 缺少 description（商店短描述取这个字段）')
    if not re.match(r'^\d+(\.\d+){1,3}$', version):
        problems += 1
        fail('版本号形态不合规：%r（应形如 1.1.0）' % version)
    else:
        print('  名称：%s（%d 字）' % (name, len(name)))
        print('  短描述：%d 字' % len(desc))
        print('  版本：%s' % version)
    if 'Chrome' in name or 'Chrome' in desc:
        problems += 1
        fail('name/description 里出现 Chrome 字样，Edge 审核会要求改成 Edge 或不提浏览器名')

    print('[2] 检查运行时文件')
    total = 0
    rows = []
    for rel in RUNTIME_FILES:
        p = os.path.join(ROOT, rel.replace('/', os.sep))
        if not os.path.exists(p):
            problems += 1
            fail('缺少 ' + rel)
            continue
        size = os.path.getsize(p)
        total += size
        rows.append((rel, size))
    for rel, size in rows:
        print('  %-32s %8.1f KB' % (rel, size / 1024))
    print('  合计 %.2f MB' % (total / 1024 / 1024))

    icons = manifest.get('icons') or {}
    if '128' not in icons:
        problems += 1
        fail('manifest.icons 缺少 128 尺寸（Edge 安装界面要用）')

    # 网页模式的资源是「运行时才加载」的，漏打包不会有任何报错，
    # 装上去才发现 .md 打不开 —— 这里对着 manifest 反查一遍
    for cs in (manifest.get('content_scripts') or []):
        for rel in list(cs.get('js') or []) + list(cs.get('css') or []):
            if rel not in RUNTIME_FILES:
                problems += 1
                fail('content_scripts 引用的 %s 不在打包清单里' % rel)
    if 'offscreen' in (manifest.get('permissions') or []):
        for rel in ('src/offscreen.html', 'src/offscreen.js', 'src/mermaid-setup.js'):
            if rel not in RUNTIME_FILES:
                problems += 1
                fail('离屏渲染需要的 %s 不在打包清单里' % rel)

    if problems:
        print('\nFAIL %d 个问题，未生成 zip' % problems)
        return 1

    out_dir = os.path.join(ROOT, 'dist')
    os.makedirs(out_dir, exist_ok=True)
    out = os.path.join(out_dir, 'md-reader-edge-%s.zip' % version)
    if os.path.exists(out):
        os.remove(out)

    print('[3] 打包 → %s' % os.path.relpath(out, ROOT))
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        z.writestr('manifest.json', json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
        for rel in RUNTIME_FILES:
            if rel == 'manifest.json':
                continue
            p = os.path.join(ROOT, rel.replace('/', os.sep))
            z.write(p, rel)

    # 回读校验：能解开、清单能解析、入口文件在
    with zipfile.ZipFile(out) as z:
        bad = z.testzip()
        if bad:
            problems += 1
            fail('压缩包损坏：' + bad)
        names = set(z.namelist())
        m = json.loads(z.read('manifest.json').decode('utf-8'))
        for need in ['manifest.json', 'background.js', 'src/reader.html']:
            if need not in names:
                problems += 1
                fail('包内缺少 ' + need)
        print('  包内 %d 个文件，清单版本 %s，背景页 %s'
              % (len(names), m.get('version'), m.get('background', {}).get('service_worker')))

    size = os.path.getsize(out)
    print('  体积 %.2f MB（%d 字节）' % (size / 1024 / 1024, size))
    if size > 20 * 1024 * 1024:
        print('  ! 超过 20 MB，上传前建议确认商店上限')

    print('\n' + ('PASS' if problems == 0 else 'FAIL') + '  产出：' + out)
    return 0 if problems == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
