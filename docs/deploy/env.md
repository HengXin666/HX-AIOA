# 环境变量与密钥总表

服务端 (Cloudflare Worker), 部署流程和安卓打包用到的所有变量都在这一张表。**新增, 改名, 删除变量必须在同一个提交里改这张表**, CI (`.github/scripts/env_doc_check.py`) 会核对 `server/src/env.ts`, `server/wrangler.toml` 和 `.github/workflows/*.yml`, 漏写或留着过期名字都会报错。

## 怎么配

- **仓库 secret / variable**: 仓库 Settings → Secrets and variables → Actions。部署 (`服务端部署` workflow) 会把它们同步成 Worker 的 secret, 配一次长期有效, 改了之后重新部署一次。
- **手动 secret**: 部署流程不管, 在 `server/` 下 `pnpm exec wrangler secret put 名字` 设一次。
- **wrangler.toml**: 写在 `server/wrangler.toml`, 随代码发布, 不是密钥。

级别: **必填** 不配跑不起来; **多账号必填** 只用一个令牌时可以不配, 要子号和接入 key 就必须配; **可选** 不配只是对应功能关掉; **插件** 只有启用对应插件才需要, 但**插件写明 "一起配" 的几项要么都配要么都不配**, 部署检查会拦。

## 部署本身 (CI)

| Worker 里 | 仓库里 | 级别 | 作用 / 缺了会怎样 |
| --- | --- | --- | --- |
| — | `CLOUDFLARE_API_TOKEN` (secret) | 必填 | 部署用的 CF API Token, 权限见 [cloudflare.md](cloudflare.md)。缺了部署直接失败 |
| — | `CLOUDFLARE_ACCOUNT_ID` (secret) | 必填 | CF 账号 id。缺了部署直接失败 |
| — | `PRIVATE_PLUGINS_KEY` (secret) | 可选 | 主人私有插件源的只读 deploy key (SSH 私钥), 部署时拉私有源, 把其中带服务端代码的插件编进 Worker (#207, 见 [private-plugins.md](../design/private-plugins.md))。缺了只部署公开部分, 私有源的服务端插件放行时返回 `plugin_needs_deploy` |
| — | `PRIVATE_PLUGINS_REPO` (variable) | 可选 | 私有插件源仓库 `owner/name`, 不配默认 `HengXin666/aioa-private-plugins` |
| — | `ANDROID_KEYSTORE_BASE64` (secret) | 可选 | 安卓正式签名的 keystore, 见 [android/signing.md](android/signing.md)。缺了安卓构建在还原签名一步失败 (本地构建没有时才退回 debug 签名) |
| — | `ANDROID_KEYSTORE_PASSWORD` (secret) | 可选 | 上面 keystore 的密码 |
| — | `SITE_GH_PAGES` (variable) | 可选 | 设为 `1` 时官网 (site.yml, #2125) 合入 main 后发布到 GitHub Pages (仓库设置里 Pages 来源选 GitHub Actions)。不设只构建不发布 |
| — | `SITE_CF_PAGES` (variable) | 可选 | 设为 `1` 时官网发布到 Cloudflare Pages, 复用上面的 `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` (令牌要 Cloudflare Pages 编辑权限)。纯静态, 不用 Pages Functions, 不占 Workers 额度。不设只构建不发布 |
| — | `SITE_CF_PROJECT` (variable) | 可选 | 官网的 Cloudflare Pages 项目名, 不配默认 `hx-aioa-site`, 首次发布时自动创建 |

## 核心

| Worker 里 | 仓库里 | 级别 | 作用 / 缺了会怎样 |
| --- | --- | --- | --- |
| `AUTH_TOKEN` | `AUTH_TOKEN` (secret, 或手动) | 必填 | 母号全权限令牌。没在仓库配时部署不覆盖 Worker 里已有的值 |
| `TOKEN_SECRET` | `TOKEN_SECRET` (secret) | 多账号必填 | 签发访问令牌, 派生 webhook 签名, 加密 GitHub 授权令牌。缺了退回用 `AUTH_TOKEN` 派生, 更换会让所有 webhookSecret 和已存令牌失效 |
| `SETUP_CODE` | `SETUP_CODE` (secret) | 多账号必填 | 一次性母号初始化口令 (`POST /api/v1/setup`)。缺了不能初始化母号 |
| `HUB` | wrangler.toml 绑定 | 必填 | Durable Object, 全部数据都在这里 |
| `CF_VERSION_METADATA` | wrangler.toml 绑定 (version_metadata) | 可选 | 本次部署的版本 id (#1401): Hub 的 schema_ver 稳定结果缓存换部署就作废重查一次 (回滚再上线也算); 没有就不分部署 |
| `METER_TAPE` | wrangler.toml 绑定 (analytics_engine_datasets, 数据集 `hx_aioa_meter`) | 可选 | SQL 计量流水 (#1749): 每次并入的增量另写进 Workers Analytics Engine (不占 DO 行读写), `ctx cf` 按丢段时间窗用 `CF_API_TOKEN` 查 WAE SQL 把丢段按入口补回 (令牌要 Account Analytics 读); 没绑就不记, 丢段照旧全算 lost |
| `HXOA_WATCH` | wrangler.toml 绑定 | 可选 | Durable Object `HxoaWatcher`, hxoa 关键节点与断线提醒的 30 秒轮询外包到这里 (#1080), 存储只有一行; 没有就照旧由 Hub 的闹钟轮询 |
| `FILES` | wrangler.toml 绑定 (R2) | 可选 | 文件桶。部署建不了桶时自动去掉, 文件接口返回 503 |
| `TEMP_MAIL_DB` | wrangler.toml 绑定 (D1) | 可选 | 临时邮箱库, 每天清理超期邮件; 邮件插件 (`hengxin666.mail`) 的列表索引, 筛选计数, 设置与转发记录也存这里 (表名 `aioa_mail*`); 声明 `pdata.store = "d1"` 的插件数据 (待办 `hengxin666.todo`, #1438) 也在这里 (表名 `aioa_pdata*`)。没有就不清理, 邮件页没有列表与筛选 (收信照常), 待办照旧存 Hub |
| `WORKFLOW_DB` | wrangler.toml 绑定 (D1) | 必填 (部署自动建) | 工作流插件自己的库 `hx-aioa-workflow` (#1440): 用户工作流 `aioa_flow` `aioa_flow_run` 与独立评审节点 `aioa_wf_run`。部署流程没有就建并写入 id, 建不了时退回绑 `temp-email-db`; 本地没绑时工作流页与评审节点报存储不可用 |
| `REVIEW_DB` | wrangler.toml 绑定 (D1) | 可选 (部署自动建) | 代码评审插件 (`hengxin666.codereview`, #2273) 自己的库 `hx-aioa-review`: 仓库配置, 评审记录, 轮次与发现台账 (表名 `cr_*`), 不与主库或别的插件库共用。部署流程没有就建并写入 id, 建不了时去掉绑定, 不退回别的库; 没绑时插件报评审存储不可用, 不开新轮 |
| `PLUGIN_MARKET` | 本地 `--var` | 可选 | 插件市场根地址, 只给本地测试用。不配就读仓库 main 的 `plugins/` |
| `DEPLOY_TARGET` | `server/wrangler.docker.json` 的 `vars` (生成) | 可选 | 部署目标 (#1480), 只有自托管写 `docker`, 由 `node tools/gen-docker-config.mjs` 写进 workerd 配置, 见 [docker.md](docker.md)。不写或别的值都算 `cf`; 部署页与切点 `deploy.caps` 按它推出哪些能力只在 CF |

## 功能 (可选)

| Worker 里 | 仓库里 | 级别 | 作用 / 缺了会怎样 |
| --- | --- | --- | --- |
| `CF_API_TOKEN` | `CF_ANALYTICS_TOKEN` (secret), 没配用 `CLOUDFLARE_API_TOKEN` | 可选 (部署总会同步) | CF 额度页, 要令牌有 Account Analytics 读权限 (#2334)。一般不用单独配, 给部署令牌加这项权限即可; 想拆开权限时配 `CF_ANALYTICS_TOKEN`, 配了优先用。令牌缺这项权限时额度页读不到数据 |
| `CF_ACCOUNT_ID` | 由 `CLOUDFLARE_ACCOUNT_ID` 同步 | 可选 (部署总会同步) | 跟着 `CF_API_TOKEN` 与 `CF_MAIL_TOKEN` 每次部署一起同步 |
| `CF_MAIL_TOKEN` | `CF_MAIL_TOKEN` (secret), 没配用 `CLOUDFLARE_API_TOKEN` | 可选 (部署总会同步) | 邮件插件 (`hengxin666.mail`, #2284) 的转发目标邮箱: 令牌权限 Account → Email Routing Addresses: Edit (一般给部署令牌加这项即可, 想拆开权限才单独配 `CF_MAIL_TOKEN`, 配了优先用, #2334), 用来列出和添加 CF 邮件路由的目标地址 (`GET/POST /api/v1/mail/dests`)。令牌缺这项权限时列不出地址, 规则编辑器改为手填在 CF 后台验证过的地址; 收信时转邮箱 (`message.forward`) 不靠它, 照常 |
| `MAIL_OUT` | wrangler.toml 绑定 (send_email) | 可选 | 邮件插件 (`hengxin666.mail`, #2284) 详情里 "转到邮箱": 用收这封信的 CF 路由地址当发信人, 发纯文本 (不带附件), CF 只投给账号下已验证的目标地址。自托管 (docker) 没有这个绑定, 转邮箱回 400 "没绑 MAIL_OUT" |
| `DRIVE` | wrangler.toml 绑定 (Service) | 可选 | HX-CF-Drive, 和下面两项三项都配了才算接入, 见 [files.md](../features/files.md) |
| `CFD_ORIGIN` | wrangler.toml `[vars]` | 可选 | Drive 公网地址, 生成直链 |
| `CFD_TOKEN` | `CFD_TOKEN` (secret) | 可选 | Drive 受限令牌 (根目录 /aioa, 读写)。缺了文件只走 R2。网盘默认也用它; 根目录改成 / 即整盘, 附件自动放 /aioa 下 |
| `CFD_DRIVE_TOKEN` | `CFD_DRIVE_TOKEN` (secret) | 可选 | 网盘用的 Drive 令牌 (根目录 /, read+write, 要用量加 stats), 见 [drive.md](../features/drive.md)。缺了网盘用 `CFD_TOKEN`, 范围是它的根目录 |
| `AZURE_TRANSLATOR_KEY` | `AZURE_TRANSLATOR_KEY` (secret) | 可选 | 微软翻译 F0, 见 [translate.md](../features/translate.md)。缺了用谷歌免费通道 |
| `AZURE_TRANSLATOR_REGION` | `AZURE_TRANSLATOR_REGION` (secret) | 可选 | 区域资源的区域, 全局资源不填 |
| `TRANSLATE_MONTH_LIMIT` | 手动 | 可选 | 每月自动停止线 (字符), 默认 180 万 |
| `TRANSLATE_PROVIDER` | 手动 | 可选 | 强制翻译通道 `azure` / `google` |
| `MIPUSH_APP_SECRET` | 手动 | 可选 | 小米推送 AppSecret, 和 `MIPUSH_PACKAGE` 一起配 |
| `MIPUSH_PACKAGE` | 手动 | 可选 | 安卓包名 |
| `WXPUSHER_APP_TOKEN` | 手动 | 可选 | WxPusher 应用 token, 和 `WXPUSHER_UID` 一起配 |
| `WXPUSHER_UID` | 手动 | 可选 | WxPusher 用户 UID |
| `VAPID_PUBLIC_KEY` | `VAPID_PUBLIC_KEY` (variable) | 可选 | Web Push 公钥 (未压缩 P-256 点, base64url), 用 `node tools/gen-vapid.mjs` 生成, 三项一起配, 见 [web/push.md](web/push.md)。缺任一项 Web 端没有浏览器推送, `GET /api/v1/webpush/key` 返回 null |
| `VAPID_PRIVATE_KEY` | `VAPID_PRIVATE_KEY` (secret) | 可选 | Web Push 私钥: base64url 的 `d`, 或整个 JWK。换了它所有浏览器订阅作废 |
| `VAPID_SUBJECT` | `VAPID_SUBJECT` (variable) | 可选 | VAPID 联系方式, `mailto:` 或 `https:` 地址, 推送服务出问题时联系你 |
| `WORKFLOW_HOOK_SECRET` | `WORKFLOW_HOOK_SECRET` (secret) | 可选 | 独立评审节点 (#769) 的验签密钥: 部署同步给 Worker, `review-node` workflow 用它签交接物。缺了 `POST /api/v1/workflow/review` 返回 503, Actions 跳过 |
| — | `AIOA_REVIEW_GRANT` (variable) | 可选 | 评审者: 群里接入的某个桥接云 Agent 的令牌 id, 换评审者改它。缺了 `review-node` 直接跳过 (关掉评审节点) |
| — | `AIOA_ALERT_CHANNEL` (variable) | 可选 | 同一 PR 第 3 次需改时告警的群号 (如 100011), 和 `AIOA_REVIEW_GRANT` 一起配 |
| — | `AIOA_BASE` (variable) | 可选 | AIOA 服务地址 (如 `https://aioa.example.com`), `review-node` 往它的 `/api/v1/workflow/review` 发交接物, 和 `AIOA_REVIEW_GRANT` 一起配 |

## 插件携带

| Worker 里 | 仓库里 | 插件 | 级别 | 作用 / 缺了会怎样 |
| --- | --- | --- | --- | --- |
| `GITHUB_TOKEN` | `AIOA_GITHUB_TOKEN` (secret) | `hengxin666.github` GitHub 接入 | 插件 | 只读 fine-grained token, cron 回填仓库, PR, Issue。缺了只靠 webhook 更新 |
| `GH_CLIENT_ID` | `AIOA_GH_CLIENT_ID` (variable) | `hengxin666.gh` GitHub 授权 | 插件, 和下一项一起配 | OAuth App 的 Client ID (开 Device Flow), 设备码授权要用。缺了只能粘贴令牌 |
| `GH_CLIENT_SECRET` | `AIOA_GH_CLIENT_SECRET` (secret) | `hengxin666.gh` GitHub 授权 | 插件, 和上一项一起配 | OAuth App 的 Client secret, 令牌 8 小时到期后自动续期要它。GitHub 2026-08 起新建 OAuth App 默认令牌 8 小时过期, 设置页显示没开也照样过期; 实测不带 secret 续不出能用的令牌。只配 ID 不配它, 部署检查报错, 设备码入口也不开 |
| `BGM_CLIENT_ID` | `AIOA_BGM_CLIENT_ID` (variable) | `hengxin666.bgm` 番剧记录 | 插件, 和下两项一起配 | bgm.tv 开发者应用的 App ID, 跳转授权要用。缺了只能粘贴个人令牌 (PAT) |
| `BGM_CLIENT_SECRET` | `AIOA_BGM_CLIENT_SECRET` (secret) | `hengxin666.bgm` 番剧记录 | 插件, 和上下两项一起配 | bgm.tv 应用的 App Secret, 换令牌与续期用, 只在服务端 |
| `BGM_REDIRECT_URI` | `AIOA_BGM_REDIRECT_URI` (variable) | `hengxin666.bgm` 番剧记录 | 插件, 和上两项一起配 | bgm 应用登记的回调地址, 填 Web 根地址加 `?bgm=callback` (如 `https://aioa.example/?bgm=callback`, 见 docs/api/bgm.md 授权回调页); 服务端只用这个, 不收客户端传的 |

本地挂载私有源用 shell 环境变量 `AIOA_PRIVATE_PLUGINS` (私有源仓库目录, 逗号分隔, 相对仓库根; 不设就扫 `private/` 下的每个目录), 只给 `pnpm run gen:private` 用, 不进 Worker。私有源里的服务端插件需要的变量写在私有源自己的 README。

`hengxin666.todo` (点子待办), `hengxin666.hxoa` (hxoa 管理) 和 `hengxin666.cloud-agent` (云 Agent 网关) 不需要服务端变量; hxoa 的管理令牌与云 Agent 网关的访问令牌都在插件里配置, 用 `TOKEN_SECRET` 派生的密钥加密存服务端。 云 Agent 进行中的回合卡存插件后端 (#22166) 也不加变量: 走已有的 `store.vps.call` (启用 hxoa 插件, 接入一台推送已登记的 hxoad, 它的 pstore 命名空间 `cloud-agent.turns`), 没有时自动照旧写 `ev` (`docs/features/turn-offload.md`)。
