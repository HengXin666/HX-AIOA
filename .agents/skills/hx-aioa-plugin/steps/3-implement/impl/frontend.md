# 插件自带前端 (contributes.frontends)

插件要自己设计的整页界面时读。设计真源是主仓 `docs/design/plugin-frontend.md`, 类型在 `protocol/src/v1/plugin-frontend.ts`, 样板是 `plugins/hengxin666.bgm/web/` (番剧记录)。

## 清单

```json
"permissions": ["ui.webview", "net:lain.bgm.tv"],
"contributes": {
  "views": [{ "id": "acme.demo.page" }],
  "frontends": [{ "id": "acme.demo.app", "title": "演示", "slot": "space.page", "entry": "web/index.html", "fallback": "acme.demo.page" }]
}
```

- `slot` 只能是整页插槽 `space.page` (接管插件空间页) 或 `app.page` (接管 `#/plugins/_page/<挂载>`, 子路径作为 `ctx` 给前端)。
- `entry` 只能是插件目录 `web/` 下的 `.html`; `fallback` 必须是本插件 `contributes.views` 里的界面, 安卓, 旧 Web, 没带包的部署都画它。
- 声明了 `frontends` 就必须有高危权限 `ui.webview`; `net:` 权限里的域名会进前端的 CSP `img-src` (只放图片, 前端不能联网)。
- 改了 `web/` 也要升 `version` (地址 `/plugin-web/<id>/<版本>/` 带版本即不可变)。

## web/ 入口

- `web/index.html` + `web/src/*.tsx` 是一个 Vite 入口, 没有自己的 `package.json`; 裸导入 (React, `@hx/ui`, Tailwind) 按 `client/web` 的依赖解析, 版本与宿主一致。
- `pnpm -C client/web build` 在主包之后把它打到 `dist/plugin-web/<id>/<版本>/`, 并往 `dist/_headers` 写该前缀的 CSP 与长缓存。
- 主题: 只用 `var(--sem-*)`; SDK 收到 `init` / `theme` 时把宿主根元素的全部 `--sem-*` 写到 `<html>` 上, 并同步 `.dark`。不在前端写死颜色, 不自带明暗两套。
- 类型检查: 照番剧记录的 `web/tsconfig.json` 把依赖与 `@hx-aioa/frame-sdk` 指到 `client/web`, 跑 `node_modules/.bin/tsc --noEmit -p plugins/<id>/web`。

## SDK 与桥

```ts
import { connect } from "@hx-aioa/frame-sdk";
const api = await connect(); // 等到宿主的 init, 主题已写好
const list = await api.get<Reply>("/api/v1/acme/list", { type: 3 });
await api.post("/api/v1/acme/mark", { id: 1 });
api.onChanged(() => void refetchVisible()); // 本插件 pdata_sync, 只重取受影响的那块
api.toast("ok", "已记上"); api.nav("#/plugins/widgets:acme.demo");
```

- `call` / `get` / `post`: 宿主带登录代调, 路径必须在本插件清单 `actions[].call.path` 的公共前缀下 (至少 `/api/v1/<名字>/`), 不含 `..` `%` `?` `#` `//`; 写操作先本地乐观改, 失败回退并 `toast`。
- `act(view, action, args)`: 调本插件界面动作, 回 `ViewReply`。
- `nav` 只许站内 `#/`; uid 由宿主定, 前端传的一律不信。
- 两个切点 `ui.plugin.frontend` (画 iframe 还是 fallback) 与 `ui.plugin.bridge` (放行哪条桥消息) 可被切面改, 不为某个插件在宿主里加分支。

## 看效果与验收

- 不登录看: 先 build 一次, 再 `pnpm -C client/web dev`, 打开 `/?mock=frame&plugin=<id>` (宿主外框 + 真 iframe + 假桥); 样例放 `protocol/fixtures/plugin-frontend/<id>/*.json`, 键是 `"GET <路径>?<按键排序的查询串>"`, `"POST <路径>"`, `"act <界面> <动作>"`, 写操作的回包可写 `{"$echo": true, ...}` 把请求体并进去。
- 截图按 2 倍像素, 明暗两套; 同类海报与卡片同一尺寸, 数据变化只重画变了的卡。

## 三方源

- 三方市场源照旧拒 `ui.webview`, 除非插件 id 在 `tools/webview-allow.json` 白名单里 (主人逐个放行)。三方前端包不随部署构建, 没有包时回落 `fallback`。
