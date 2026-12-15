# CSDN 清爽阅读

在 Tampermonkey 或 Violentmonkey 中新建脚本，用 [csdn-quiet.user.js](./csdn-quiet.user.js) 的全部内容替换默认模板，保存后刷新已打开的 CSDN 页面。

- 文章页保留标题、作者链接和正文，隐藏侧栏、AI 聊天框、推荐区和评论。正文只展开页面已经加载的部分。
- 复制代码时，选中文字后按 Ctrl+C 或 ⌘C，也可使用浏览器右键菜单。脚本隐藏了站点的复制按钮。
- 作者页保留个人资料、导航和文章列表，隐藏固定浮窗和登录提示。部分固定工具按钮也可能一起隐藏。
- CSDN 各子站使用浏览器的 Navigation API 拦截发往 `passport.csdn.net` 的自动跳转。登录站本身不运行脚本。浏览器缺少该 API 或跳转不可取消时，这项功能不会生效。

可退出登录后打开[示例文章](https://blog.csdn.net/gitblog_01017/article/details/157316736)，停留十秒，再滚动到文末检查是否被遮挡。点击作者名可检查作者页的文章列表和导航。
