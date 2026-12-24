# Docker 页 (#206)

资源 → Docker: 一台主机上的容器按 compose 项目分组, 看详情, 日志, compose 配置文件, 启停, 进入容器的终端。Web 与安卓都是独立的大页 (不再放在终端左栏), 两端组件同名 (#214): `DockerPage` `DockerList` `DockerDetail` `DockerLogs` `ComposeView`。

## 连接与鉴权

- 门槛与终端完全相同 (三道门): 探针 key 带 `probe:shell`, 探针本机 `AIOA_SHELL=1`, 主账号密码换 60 秒票据。票据与终端页共用 (Web `termTabs.validTicket`, 安卓资源页的 `tickets`), 同一主机输一次密码, 60 秒内两边都能开。
- 页面开一个 `term_open {kind:"dk"}` 的会话: Hub 照常验票据并登记 sid, 探针不开 pty (`probe-term.mjs` 的 `NO_IO`), 只让 `dk_*` 帧挂在这个 sid 上; 接回 (`term_attach`), 脱离, 30 分钟保留与终端会话一样, 也占每台主机 8 个会话的名额。Docker 会话不能发 `fs_*` (探针回 "Docker 会话不能操作文件")。
- Web 的会话记在 sessionStorage (`aioa.docker.sessions`, `term/dk-hosts.ts`), 刷新或回到页面免密码接回; 安卓离开页面结束会话 (`DockerConn.close`)。
- 旧探针: 认 `kind` 的最低版本是 `DK_PROBE_MIN = 8` (`protocol/src/v1/term-docker.ts`), 它是单独的常量, 不随探针的 `PROBE_VERSION` (`tools/probe.mjs`) 升版本而变。Hub 看探针报的 `pv`, 更早的直接回 `term_close` "探针版本太旧..." (不转给探针, 免得旧探针照常开一个 pty); 页面也按主机卡片的 `pv` 先显示 "探针版本太旧" 与去主机页更新的入口。
- 审计: 打开 Docker 会话记一条不响铃的 "Docker 页已连接" (终端仍是响铃的 "终端已打开")。

## 帧 (`protocol/src/v1/term-docker.ts`)

| 方向 | 帧 |
| --- | --- |
| App → Hub → 探针 | `{t:"term_open", sid, subject, ticket, cols, rows, kind:"dk"}` (Hub 去掉 subject 与 ticket) |
| App → 探针 | `dk_list` `dk_logs {cid, tail?}` `dk_action {cid, action: start / stop / restart}` `dk_cancel` `dk_inspect {cid}` `dk_compose {project}`, 都带 `sid, id` |
| 探针 → App | `{t:"dk_res", sid, id, err?, available?, containers?, inspect?, files?}` `dk_log {d}` (日志块, base64) `dk_end {reason?}` |

- 容器 `DkContainer`: `id name image state status created ports mounts project? service? cmd? workdir? configFiles?`。
- 详情 `DkInspect` (`dk_inspect`, Engine API `/containers/<id>/json`): `env` (KEY=VALUE), `restart` (策略, 带次数写成 `on-failure:3`), `networks [{name, ip?}]`, `started` (ISO), `health`。
- compose 文件 `DkComposeFile`: `{path, text?, err?}`, 每个最多 64 KB (`DK_COMPOSE_MAX_BYTES`), 一个项目最多 8 个 (`DK_COMPOSE_MAX_FILES`)。
- `dk_*` 帧方向受限, 只能挂在本连接已接上的会话上 (`server/src/terminal.ts`), 子号一律拒绝。

## compose 识别 (`tools/probe-docker-compose.mjs`)

docker compose 起的容器带这些标签, 探针在 `dk_list` 里读出来:

| 标签 | 字段 |
| --- | --- |
| `com.docker.compose.project` | `project` (分组依据; 没有就是独立容器) |
| `com.docker.compose.service` | `service` (列表里显示服务名) |
| `com.docker.compose.project.working_dir` | `workdir` |
| `com.docker.compose.project.config_files` | `configFiles` (逗号分隔; 相对路径按工作目录补全, 去重) |

- `dk_compose {project}` 只收项目名: 探针重新列容器, 汇总这个项目全部容器标签里的配置文件 (各服务通常相同), 再逐个读。页面给不了路径, 读不到标签外的文件。
- 文件以安装探针的用户权限读取。读不到时按文件给原因, 不让整个请求失败: 不存在 (移走或删了), 没有权限, 不是普通文件, 超过 64 KB; 项目没有记录配置文件 (不是 compose 起的或 compose 太旧) 回空列表, 页面写明原因。
- 项目级的 `docker compose up / down / restart` 没做: 要探针另起 CLI 进程, down 会删容器, 风险大于收益; 需要时在终端里跑。

## 页面

- Web `client/web/src/ui/docker/`, 路由 `#/res/docker/<主机>/<容器 id>` (侧栏 资源 → Docker, 只给主人)。电脑宽度左列表右详情 (`kit/Panes` 的 `TwoPane`), 窄屏列表点进去推入详情 (返回回列表); 窄屏也开放 (与终端页同为 `App.tsx` 的例外, 手机下载页有入口)。主机用 `Select` 切换, 记在本机 (`aioa.docker.host`); 连着且页面可见时每 30 秒刷新列表 (探针不推容器变化, 每次经 Hub 转一来一回, #1169), 启停重启后当场重取。
- 列表 (`DockerList`): 每个项目一组, 组头是项目名, "运行数 / 总数 运行中", 工作目录; 行是 `Item` (服务名, 镜像, 对外端口, 状态 `Badge`); 独立容器一组在最后。
- 详情 (`DockerDetail`): 名字, 状态, "进入终端" 与 启动 / 重启 / 停止 (都先 `KitConfirm`, 失败留在框里); `KitTabs` 分页: 概览 (状态, 镜像, 命令, 启动时刻, 重启策略, 健康, 网络, compose 项目与服务), 端口 (`KitTable`), 挂载, 环境变量 (值默认遮住, 开关才显示), 日志 (大的跟随视图, 最近 500 行后跟随, 离开这一页就 `dk_cancel`), Compose (只在 compose 容器上)。
- `ComposeView`: 工作目录 + 每个文件的路径和只读代码块 (Web 用 HX-UI `CodeBlock`, yaml 高亮, 可复制下载; 安卓用组件库 `CodeBlock`, 对齐 HX-UI CodeBlock); 读不到的文件是 `KitNotice` 写原因。
- "进入终端": 跳到终端页 `#/res/term/<主机>/exec/<容器名>`, 新标签 (标题 "主机 · 容器名") 接上后跑 `execCommand` (`docker exec -it <名> sh -c 'command -v bash >/dev/null && exec bash || exec sh'`)。
- 安卓 `app/.../ui/docker/`: 资源页 "Docker" 一行进入 (只在有开了终端的在线主机时显示), 用状态切整页, 返回关页面 (`MetricsPage` 的 `BackHandler`); 手机列表 → 推入详情 (`DockerPage` 的 `BackHandler` 退回列表), 840dp 起两栏。只用组件库: `KitPage` `SectionTitle` `ListGroup` `HomeRow` `SoftTag` `KitTabs` `KitTable` `KitNotice` `KitQuiet` `StateBody` `HxButton` `KitConfirm` `FlatSwitch` `CodeBlock`。"进入终端" 在资源页开终端标签 (`TermTab.init`)。
- 截图自检: Web `pnpm -C client/web dev` 后开 `/?dkmock#/res/docker/nas/a1` (假容器, compose 文件与读不到的文件, 日志); 安卓画廊 "Docker" 页, 截图测试 `KitScreenshotTest.codeBlock`。

## 测试

- 服务端 `server/test/terminal-docker.test.ts` (Docker 会话的三道门, 旧探针挡在 Hub, dk 帧方向与上限), `server/test/probe-docker.test.ts` (假 Engine API 上的 compose 标签与文件读取: 不存在, 没权限, 太大, 目录; 详情整理; Docker 会话不开 pty)。
- 端到端 `tools/e2e-term.mjs` 末尾: 真探针上开 Docker 会话, `dk_list` 有回包, `dk_compose` 回 files 数组 (本机没有 Docker 时回原因), Docker 会话不能操作文件, 也没有 shell 输出。
- 安卓 `DockerPageTest` (kind 帧, 分组, compose / 详情回包), 组件库 `CodeBlockTest` (yaml 着色)。
