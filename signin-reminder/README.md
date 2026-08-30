# KDays 签到提示

用于 KDays Next，在论坛首页导航栏显示签到入口，并显示当天签到状态。

## 行为

- 未登录时不显示按钮；
- 登录后，调用论坛自身的 `POST /api/plugin/call?do=signInHistory` 检查当天状态；
- 未签到时“签到”按钮，点击后前往 `https://bbs2.kdays.net/plugin/task/signin`；
- Cloudflare 验证会自动点击；腾讯验证码不能用 `click()` 触发，所以只跳到签到页面，需要手动点击；
- 签到成功后，在浏览器本地记录已签到的日期。
