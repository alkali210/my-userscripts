# KDays 代码块语法高亮

基于 Highlight.js，为论坛渲染出的 BBCode/Markdown 代码块添加语法高亮。

## 行为

- 代码块带有 `data-style`、`data-language`、`language-*` 等语言元数据时，严格使用作者标注的语言。
- 明确标注为 `text` / `plaintext` 时保持纯文本。
- 只有论坛标题显示为 `Code`、且不存在语言元数据时才自动识别。
- 自动识别仅限脚本中 `AUTO_DETECT_LANGUAGES` 列出的常用语言，避免在 Highlight.js 的全部语言间误判。
- 常用语言全部识别失败时按纯文本处理，不强行选择语言。
- 单行代码块一律按纯文本处理。
- 支持 KDays 的深色/浅色主题、动态加载的回复以及 Nuxt 站内跳转。

默认自动识别：JavaScript、TypeScript、Python、Java、C#、C++、Go、Rust、Shell、JSON、HTML/XML、CSS、SQL。
