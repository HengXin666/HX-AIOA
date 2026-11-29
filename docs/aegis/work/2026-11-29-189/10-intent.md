# #189 每个账号自己接入 GitHub 与个人信息页 (意图与设计, 未开工)

> 来源: 主人原话 (2026-11-29): "令牌配置不要配置在 GitHub 那边, 如果要变成共用, 就得存储到我们的数据表里面去, 这样别人才能去用, 也就是顺便把别人的密钥也存储下来。也就是说, 别人也能接入 GitHub 去展示他们自己的消息 ... 同理 ... 就可以去做一个个人信息页了, 也就是展示别人的个人信息, 让他们能看到别人的 GitHub 等相关内容。"
> 关联: #188 (只做了 "成员只读看主人的 GitHub", 理解偏了, 本 issue 是正确方向), docs/features/multi-user.md, docs/features/gh.md。

## 目标
1. **每个账号自己接入 GitHub**: 令牌不再只靠部署环境变量 `GITHUB_TOKEN`, 而是存进我们的库 (按账号一行), 主人和成员都能在 "我的 → GitHub" 里填自己的令牌 (或 OAuth), 各看各的仓库, 动态, 热力, 走势。
2. **个人信息页**: 每个账号一页资料 (头像, 名字, 简介, 绑定的 GitHub 摘要: 热力格, 常用仓库, 最近动态...), 别人点头像 / 成员列表能打开看。GitHub 只是第一块, 以后可以挂别的 (博客, 状态...)。

## 现状 (代码位置)
- `server/src/github/service.ts`: `GithubService` 只有一份, 令牌读 `this.env.GITHUB_TOKEN` (约 6 处), 状态存在 Hub DO 的 KV / 表里, 全是主人的。
- `server/src/github/gate.ts` `githubOf(core)`: 插件 `hengxin666.github` 门控, 返回唯一的 service。
- `server/src/github/api.ts`: 路由; #188 把读接口改成 ROOM + `config.githubViewers()` 授权, 写接口 OWNER。
- webhook: 仓库推送进来按仓库更新主人的数据 (`server/src/github/*webhook*`)。
- 账号: 主 Hub 一个库 (`server/src/accounts/*`), 成员 principal 为 `{ owner: false, member: { user } }` (`server/src/hub.ts` preAuth)。
- 密钥存放: 现在没有按账号存第三方令牌的表。

## 设计草案
- **表** `user_secret (user TEXT, kind TEXT, value BLOB, at INTEGER, PRIMARY KEY (user, kind))`, kind = `github`; value 用部署密钥 (`TOKEN_SECRET`) 派生的 AES-GCM 加密, 接口永不回显明文, 只回 `{ set: true, login, scopes, at }`。主人的 `GITHUB_TOKEN` 环境变量保留作兜底 (主人没填时用它)。
- **service 按账号**: `githubOf(core, userId)` 返回该账号的 service 实例, 数据表加 `user` 列 (或按 `user` 前缀分 KV 键), 现有主人数据迁成 owner 的那份。注意 DO 行读写额度 (#169): 回填与同步要节流, 成员默认不开实时 webhook, 先用定时拉 (events API / GraphQL contributions)。
- **接口**: `PUT/DELETE /api/v1/me/github` (存 / 删自己的令牌, 校验一次 `GET /user` 拿 login), 现有 `/api/v1/github/*` 默认读 "自己的"; `GET /api/v1/users/{id}/profile` 返回个人信息页数据 (公开字段 + 对方绑定的 GitHub 摘要, 对方可在设置里关掉展示)。
- **#188 的 viewers 授权**: 改为 "个人信息页里展示 GitHub 摘要" 的可见性开关后可删掉, 或保留为 "看主人的完整 GitHub 页"。
- **客户端**: Web/安卓 "我的 → GitHub" 绑定页; 资源 → GitHub 显示自己的; 新增个人信息页 (头像菜单 "查看资料" / 成员列表进入), 安卓同步。
- **文档**: 更新 docs/features/multi-user.md 与 gh.md (GitHub 从 "主人的外部资源" 变为 "账号自己的")。

## 拆分建议
1. 后端: user_secret 表 + 加解密 + `/me/github` 接口 + 测试。
2. 后端: GithubService 按账号实例化 + 数据迁移 + 节流。
3. 后端: 个人信息页接口。
4. Web: 绑定页, 资源 GitHub 改读自己的, 个人信息页。
5. 安卓: 同上。

## 状态
- 2026-11-29 oa_2 因当日额度不足只登记了设计, 未改代码。接手时从第 1 步开始。
