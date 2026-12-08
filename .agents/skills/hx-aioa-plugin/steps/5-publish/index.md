# 5 上架

只做一件事: 让插件进市场并在部署上可用。

## 版本

- 插件目录 (清单, README, prompt, skill) 有任何改动就升 `version`, 与 `plugins/index.json` 的版本一起改, 再跑 `pnpm run build:index` 同步内嵌清单; 不能倒退。CI 按 `BASE` 检查。
- 只改服务端代码不改清单时插件版本可以不变, 但改了代码里实现的服务, 事件, 贡献或出网主机, 就要改清单并升版本。

## 放到哪个源

| 源 | 谁能用 | 规则 |
|---|---|---|
| 官方源 (本仓库 `plugins/`) | 所有部署 | PR 作者的登录名必须等于 id 的命名空间 (维护者除外); 可以 `"server": true` |
| 主人私有源 (`HengXin666/aioa-private-plugins`) | 只有这次部署 (源码不公开; 只有主人能加源和放行, 放行后每个账号自己启用, 数据归自己) | 可以用 `hengxin666.*`; 服务端代码可以放私有源 `<id>/server/plugin.ts`, 部署配了 `PRIVATE_PLUGINS_KEY` 时构建时编入 (#207), 见 `docs/design/private-plugins.md` |
| 第三方源 (管理员加的 GitHub 仓库) | 放行它的部署 | id 必须是 `<作者>.<名字>`, 不能用 `hengxin666.*` 或旧 id, 不能 `"server": true`; 放行要带详情给的 `digest` |
| 本地导入 (管理员粘贴清单 + 提示词或给插件目录链接, #118) | 导入它的部署 | 约束同第三方源; 每个 id 只留当前版本, 更新要升版本再导入; 接口 `POST /api/v1/plugin-imports`, 见 `docs/api/plugins.md` |

## 顺序

1. L0 / L1 / L3: PR 合进 main (或推到私有源), 市场最多 30 分钟后可见 (管理员打开详情或刷新市场源立即重拉), 管理员放行, 各账号启用。
2. L2a: 代码, `L2A_PLUGINS`, 登记表, 清单在同一个主仓 PR (私有源的服务端插件: 代码与清单推到私有源 main, 不改主仓); 合并后手动部署 (`gh workflow run deploy.yml --ref main`), 核对服务地址的 `/version.json` 的 sha; 部署完管理员才能放行 (部署前放行返回 409 `plugin_needs_deploy`); 白名单变化本身不触发部署, 账号开关也不部署。
3. 升级迁移 (`server/src/plugins/builtins.ts`) 只给插件化之前就写死在服务端的那几个 (待办, GitHub 接入, GitHub 授权) 用打包清单自动放行并为主人启用; 新的服务端插件不会自动放行, 部署后要管理员放行。
4. 放行新版不会自动换到每个账号: 开着自动更新的安装立即换, 关了的在详情页点更新。

## 过关条件

- 市场列表与详情看得到新版本; 放行无冲突; 目标端启用后功能可用。
