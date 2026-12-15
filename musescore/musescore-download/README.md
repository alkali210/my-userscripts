# MuseScore Download All Pages

用于 [MuseScore](https://musescore.com/) 谱面页面的用户脚本（[musescore-download-all.user.js](./musescore-download-all.user.js)），一键将当前谱面的所有页面合并为**矢量 PDF** 或打包为 **ZIP（原始 SVG/PNG）** 下载。

## 行为

- **页面抓取**：优先通过滚动谱面阅读器触发懒加载以捕获每页真实链接（兼容签名 URL，完成后恢复原滚动位置）；不可用时回退至页面预加载/元数据链接并发探测下载，跨域时自动降级使用 `GM_xmlhttpRequest`。
- **导出格式**：
  - **PDF（默认）**：使用 `jsPDF` + `svg2pdf.js` 将 SVG 直接转为矢量 PDF（保留原始清晰度、自动适配纸张比例与横竖版，同时兼容 PNG 页面）。
  - **ZIP**：内置无压缩 ZIP 打包器，按页序保存原始 SVG/PNG 文件。
- **自动命名**：按谱面标题与 ID 自动命名为 `<标题> - <ID>.pdf`（或 `.zip`）；若部分页面受访问限制，仍会导出已获取到的页面并弹出提示。
