"""
生成扩展图标（纯标准库，无 Pillow 依赖）
    python tools/make_icons.py
产物：icons/icon16.png, icon48.png, icon128.png
图形：圆角方形渐变底 + 白色 "M" 折线，小尺寸下也认得出。
"""
import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'icons')

# 100x100 设计坐标系
W = H = 100.0
RADIUS = 22.0
BG_TOP = (0x3B, 0x6E, 0xF5)
BG_BOTTOM = (0x24, 0x4A, 0xC8)
LINE_W = 5.6
STROKE = [(30.0, 74.0), (30.0, 32.0), (50.0, 58.0), (70.0, 32.0), (70.0, 74.0)]


def rounded_rect_sdf(x, y):
    r = RADIUS
    qx = abs(x - W / 2) - (W / 2 - r)
    qy = abs(y - H / 2) - (H / 2 - r)
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def seg_dist(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    denom = vx * vx + vy * vy
    t = 0.0 if denom == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / denom))
    return math.hypot(px - (ax + t * vx), py - (ay + t * vy))


def stroke_dist(x, y):
    return min(
        seg_dist(x, y, *STROKE[0], *STROKE[1]),
        seg_dist(x, y, *STROKE[1], *STROKE[2]),
        seg_dist(x, y, *STROKE[2], *STROKE[3]),
        seg_dist(x, y, *STROKE[3], *STROKE[4]),
    )


def render(size, samples=4):
    scale = size / W
    rows = []
    total = samples * samples
    for py in range(size):
        row = []
        for px in range(size):
            cov_bg = 0
            cov_line = 0
            for sy in range(samples):
                for sx in range(samples):
                    fx = (px + (sx + 0.5) / samples) / scale
                    fy = (py + (sy + 0.5) / samples) / scale
                    if rounded_rect_sdf(fx, fy) <= 0:
                        cov_bg += 1
                        if stroke_dist(fx, fy) <= LINE_W:
                            cov_line += 1
            a_bg = cov_bg / total
            if a_bg <= 0:
                row.append((0, 0, 0, 0))
                continue
            a_line = (cov_line / total) / a_bg if a_bg else 0.0
            a_line = min(1.0, a_line)

            t = py / max(1, size - 1)
            br = BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * t
            bg = BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * t
            bb = BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * t

            r = br * (1 - a_line) + 255 * a_line
            g = bg * (1 - a_line) + 255 * a_line
            b = bb * (1 - a_line) + 255 * a_line

            row.append((int(round(r)), int(round(g)), int(round(b)), int(round(a_bg * 255))))
        rows.append(row)
    return rows


def write_png(path, size, rows):
    raw = bytearray()
    for row in rows:
        raw.append(0)  # filter type 0
        for px in row:
            raw.extend(px)

    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data +
                struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF))

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) +
           chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + chunk(b'IEND', b''))
    with open(path, 'wb') as f:
        f.write(png)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in (16, 48, 128):
        rows = render(size)
        path = os.path.join(OUT_DIR, 'icon%d.png' % size)
        write_png(path, size, rows)
        print('wrote %s (%d bytes)' % (path, os.path.getsize(path)))


if __name__ == '__main__':
    main()
