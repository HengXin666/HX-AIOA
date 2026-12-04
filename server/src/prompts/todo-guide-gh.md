### GitHub issue (经服务端代办, 你拿不到也不需要 GitHub 令牌)
- 关联了 issue 的待办会自动同步: issue 关闭 = done, 有评论 = doing, 重新打开 = 回到 open。
- 建 issue 并关联待办: `hxaioa api POST /api/v1/gh/issues/<owner>/<repo> '{"title":"...","body":"...","parent":75,"todo":{"channel":"{{channel}}","id":"t-542"}}'` (parent 可选, 挂到父 issue 下)。
- 看 issue: `hxaioa api GET /api/v1/gh/issues/<owner>/<repo>` (?state=all) 或 `.../<号>`; 评论: `POST .../<号>/comments '{"body":"..."}'`; 关闭: `PATCH .../<号> '{"state":"closed"}'`。
- 403 说明仓库没放行或你没权限: 在群里告诉主人去 GitHub 授权插件里打开, 不要重试。
