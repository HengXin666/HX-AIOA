# 番剧记录 (bgm.tv)

连接你的 bgm.tv (Bangumi) 账号, 在 AIOA 里快速更新追番进度, 看每日放送, 搜动画, 看自己的动画收藏。只做动画。

- 连接 (三步): ① 打开 Bangumi 令牌页 (https://next.bgm.tv/demo/access-token), 登录后创建个人 Access Token 并复制; ② 粘贴到 "Access Token" 框点 "连接并验证", 令牌不对或过期就地提示, 改了再点; ③ 连上直接进追番主页。不用注册 bgm 应用; 部署配了应用时, 折叠段里也能跳转 bgm.tv 授权。
- 追番主页: 首屏是今日更新 / 待看与在看海报墙, 每张卡下常显 "看完第 n 集", 一点写回 bgm; 收藏, 放送, 发现 (搜索), 我的 (更换令牌, 断开) 在后面的页签。
- 不轮询: 记了进度后经长连接实时刷新各端开着的界面与今日更新卡片。
- 令牌只存在服务端, 加密保存, 界面和任何接口都不会再显示它; 断开连接即删除。
- 数据有缓存: 每日放送 6 小时, 搜索 30 分钟, 收藏 5 分钟; bgm.tv 暂时连不上时显示上次的数据并提示。

接口见 `docs/api/bgm.md`。

## 自带前端 (开发)

插件自带一个 Web 前端 (`web/`, 清单 `contributes.frontends`, 需要权限 `ui.webview`): 今日更新一行, 在看 / 想看 / 看过三栏看板, 点海报进详情 (选集格, 状态切换)。它跑在宿主的沙箱 iframe 里, 只经前端 SDK `@hx-aioa/frame-sdk` (桥消息 `aioa.frame/1`) 调本插件的 `/api/v1/bgm/` 接口, 颜色只用宿主给的 `--sem-*` 令牌; 没有自己的 `package.json`, 依赖按 `client/web` 的解析 (设计见 `docs/design/plugin-frontend.md`)。

- 构建: `pnpm -C client/web build` 顺带打成 `dist/plugin-web/hengxin666.bgm/<版本>/`, CSP 写进 `dist/_headers`。
- 不登录看效果: 先 build 一次, 再 `pnpm -C client/web dev`, 打开 `/?mock=frame&plugin=hengxin666.bgm` (宿主外框 + 真 iframe + 假桥; 样例在 `protocol/fixtures/plugin-frontend/hengxin666.bgm/`, 书架是假的, 条目与章节取自 bgm.tv), `&theme=light` 看浅色, `&delay=<毫秒>` 看骨架。单独打开 `web/index.html` 没有宿主, 只会提示去 AIOA 里打开。
- 类型检查: 仓库根 `node_modules/.bin/tsc --noEmit -p plugins/hengxin666.bgm/web`。
- 海报全局一个尺寸 (`web/src/Poster.tsx` 的 `POSTER_W`, 2:3), 今日更新, 各栏, 详情封面都用同一个组件。
