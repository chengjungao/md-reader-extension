# 第三方组件声明

本扩展在分发时包含以下第三方组件。它们都是本地打包、不联网加载的。

## Mermaid

- 版本：11（构建产物 `vendor/mermaid.min.js`）
- 用途：把 Markdown 里的 ```mermaid 代码块渲染成 SVG 图表
- 许可：MIT
- 许可全文：`vendor/LICENSE-mermaid.txt`
- 源码仓库：https://github.com/mermaid-js/mermaid
- 说明：`mermaid.min.js` 是上游发布流程产出的**压缩构建**（esbuild），
  不是混淆代码；它由上游项目在每次发布时生成，本扩展只是原样分发，未做二次加工。

## 说明

本扩展自身代码（`src/`、`background.js`、`tools/`）为原创，未使用其他运行时依赖。
