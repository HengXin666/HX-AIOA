# 插件自带前端 (#2624, Refs #2617 #2351)

主人原话 (2027-01-02 17:37, 授权依据): "他没有自定义的 UI 吗? 为什么总是要用我们这边的 UI? 他自己不能自带吗?"

插件可以带自己的网页前端, 宿主只给数据, 动作, 主题令牌与切面, 不再强迫插件用宿主的声明式界面。声明式界面 (`views` + `mounts`) 照旧, 是不支持的端与旧构建的回落。#2351 的方案 B 至此从 "待定" 改为 "做"。

## 1. 清单

```json
"permissions": ["ui.webview", "net:lain.bgm.tv"],
"contributes": {
  "views": [{ "id": "acme.demo.page" }],
  "frontends": [{ "id": "acme.demo.app", "title": "演示", "slot": "space.page", "entry": "web/index.html", "fallback": "acme.demo.page" }]
}
```

- 扩展点 `frontends` (`protocol/src/v1/plugin-frontend.ts` 的 `FrontendDecl`, 校验在 `plugin-v2.ts`): `slot` 只能是整页插槽 `app.page` / `space.page`; `entry` 只能是插件目录里 `web/` 下的 `.html`; `fallback` 必须是同插件 `contributes.views` 里的界面; 声明了就必须有高危权限 `ui.webview` (放行与启用时单独确认)。
- `space.page` 的前端接管整个插件空间页 (`#/plugins/widgets:<id>`, 原来的面板网格与 `space.page` 挂载都不画); `app.page` 的前端接管该插件的 `#/plugins/_page/<挂载>` 页, 子路径作为 `ctx` 交给前端。
- 按端兼容 (`plugin-clients.ts`): `frontends` 与它要的 `ui.webview` 不算界面需求 (总有 fallback), 安卓与旧 Web 照常可用, 画 fallback。能力表 Web 自 web-1312 起 `perms["ui.webview"]` 与 `points.frontends`。

## 2. 宿主怎么画 (切点)

| 切点 | 入参 | 结果 | `core:` |
| --- | --- | --- | --- |
| `ui.plugin.frontend` | `plugin, decl, slot, ctx?, caps, version?, perms?` | `{kind:"frame", src, sandbox:"allow-scripts", csp}` 或 `{kind:"views", view}` (空串 = 原界面) | 协议 `pluginFrontend`: 有声明, 插槽对, 端有 `ui.webview`, 这次部署带了包 → frame; 否则 fallback |
| `ui.plugin.bridge` | `plugin, allow, msg` | `{ok:true, msg}` 或 `{ok:false, error}` | 协议 `pluginBridge`: `call` 只许 `allow` 前缀且无 `..` `%` `?` `#` `//`; `act` 只许本插件界面; `nav` 只许站内 `#/` |

- Web 客户端切面运行 `client/web/src/core/ui-aop.ts`: `aroundUi(point, (jp, next) => ...)` 挂, `runUi(point, input, core)` 跑; 后登记的在外层, `core:` 永远最里层; 多个插件各自的条件短路共存, 一层抛错只跳过它自己。自测 `client/web/src/core/ui-aop.check.ts`。
- 分岔 `client/web/src/ui/pview/FrontendGate.tsx` 用在 `PluginPage` (`app.page`, `pview/Slot.tsx`) 与 `SpaceBoard` (`space.page`); 外框一直是宿主的 `KitPage` 页头 (`fill`), iframe 只在页头下面。
- `version` / `perms` / 接口前缀 `allow` 来自构建 (`__PLUGIN_WEB__`, 见第 4 节); 声明本身来自 `GET /plugin-contrib/frontends` (服务端按放行, 启用与端过滤, 所以没放行 `ui.webview` 的版本不会画)。

## 3. 桥与隔离

- iframe `sandbox="allow-scripts"`, 不给 `allow-same-origin`: 前端是不透明源, 读不到宿主的令牌, Cookie, localStorage, IndexedDB; 页面头里的 CSP 也带 `sandbox allow-scripts`, 直接打开这个地址同样是沙箱。
- CSP: `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob: <清单 net: 域名>; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`。前端不能联网, 数据只经桥。
- 消息都带 `ch: "aioa.frame/1"` (类型 `HostMsg` / `FrameMsg`)。宿主只认 `event.source === iframe.contentWindow` 的消息, 每条先过 `parseFrameMsg` (边界解析, 只抄认识的字段, 超限丢掉) 再过 `ui.plugin.bridge`。
  - 宿主 → 前端: `init` (插件, 前端 id, 插槽, ctx, 主题, caps), `theme` (宿主换主题时, 值是根元素全部 `--sem-*` 的计算值 + 明暗), `changed` (本插件 `pdata_sync`, 600ms 防抖; 前端自己局部重取, iframe 不重载), `reply`。
  - 前端 → 宿主: `ready`, `call` (经宿主带登录的 `apiRaw` 代调本插件接口), `act` (经 `POST /plugin-view/<插件>/<界面>` 调本插件界面动作, 回 `ViewReply`, 回包的 toast / go / copy 宿主照常执行), `nav` (站内 `goTo`), `toast` (`kitToast`)。
- 接口前缀 `allow` 从清单 `contributes.actions[].call.path` 按段取公共前缀 (`frontendAllow`, 至少 `/api/v1/<名字>/`, 更短就一个也不放), 宿主代码不写插件名。uid 由宿主定, 前端传的一律不信。

## 4. 分发

- 源码: `plugins/<id>/web/` 是一个 Vite 入口 (`index.html` + `src/*.tsx`), 没有自己的 `package.json`; 裸导入 (React, `@hx/ui`, Tailwind) 一律按 `client/web` 的依赖解析, 版本与宿主一致。SDK 用 `import { connect } from "@hx-aioa/frame-sdk"` (构建把别名指到 `client/web/src/frame-sdk/index.ts`, 零依赖)。
- 构建: `pnpm -C client/web build` (deploy.yml 用的同一条) 在主包之后由 `client/web/plugin-web.ts` 把每个带 `frontends` 且有 `ui.webview` 的插件打到 `dist/plugin-web/<id>/<版本>/`, 并往 `dist/_headers` 追加该前缀的 CSP (图片域名由清单 `net:` 权限生成, 主仓不写死任何域名), `Cache-Control: public, max-age=31536000, immutable` (地址带版本即不可变) 与 `Access-Control-Allow-Origin: *` (不透明源拉模块脚本与字体走 CORS)。私有源要带前端时用 `AIOA_PLUGIN_WEB_DIRS` 指过来 (注意 Web 静态资源对能访问部署的人都可下载)。
- 地址 `/plugin-web/<id>/<版本>/index.html`, 随 Worker 静态资源部署, 不进 Worker, 不计请求额度。
- dev / preview 下 `/plugin-web/*` 读 `dist` (先跑一次 build), 带同样的头。截图 `/?mock=frame&plugin=<id>` (`client/web/src/ui/pview/frame.harness.tsx`): 宿主外框 + 真 iframe + 假桥, `call` 按 `protocol/fixtures/plugin-frontend/<id>/*.json` 里的表回 (`"GET /api/v1/x/list?type=3"` 查询串按键排序, `"GET /api/v1/x/list"` 不看查询串, `"act <界面> <动作>"`), 读不到的 GET 回 404, 写操作回 `{}`, 回包写成 `{"$echo": true, ...}` 时把请求体并进回包; 页头 "模拟数据变化" 发一次 `changed`; `&delay=<毫秒>`, `&theme=light`。

## 5. 三方源

- 官方源与主人私有源 (`check-plugins --all`) 可以申请 `ui.webview`。三方市场源照旧拒, 除非插件 id 在 `tools/webview-allow.json` 的白名单里 (默认空, 主人逐个放行才加)。
- 三方插件的前端包不随部署构建 (没有 `dist/plugin-web/<id>`), 所以就算放行, 没有包时 `ui.plugin.frontend` 的 `core:` 也回落 fallback; 三方前端包的分发 (摘要核对, 按版本拉取) 另开单。

## 6. 端差异与跟进

- Web: 本文全部 (web-1312 起)。
- 安卓 (还没做, 跟进): `WebView` + `WebViewAssetLoader` 从应用内路径加载前端包, 桥用 `WebMessagePort` (`postWebMessage` 建通道, 只认自己建的端口), 不用 `addJavascriptInterface`; JS 开, 文件访问与内容访问关, 不给 Cookie; 同一套 `HostMsg` / `FrameMsg` 与两个切点。做好前安卓画 fallback (能力表不登记 `ui.webview`)。
- 不做: `app.page` / `space.page` 之外的插槽 (卡片, 消息下方等仍只用声明式界面); 前端直接联网; 插件前端读别的插件的数据。
