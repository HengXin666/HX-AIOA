# #177 证据

- `mail-otp.png`: Web 邮件页顶部最新验证码卡片 (3 分钟前收到, 9 分钟内有效), 等新的按钮, 列表验证码小标。
- `node --test server/test/mail-otp.test.ts server/test/mail-digest.test.ts`: 11 通过; 快照未改动。
- 安卓 `MailList.kt` 由 android CI 编译。
