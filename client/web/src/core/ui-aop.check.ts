// 客户端切面运行与插件自带前端的两个切点 (#2624) 自测: node --import tsx src/core/ui-aop.check.ts (不进应用包)
// 挂一层 around 能改结果; 两个插件各自的条件短路 (是我的 ? 自己处理 : next()) 共存; core 永远最里层; 桥的边界解析与放行
import { checkManifest, FRAME_CH, frontendAllow, frontendCsp, parseFrameMsg, pluginBridge, pluginFrontend, type BridgeIn, type BridgeOut, type FrontendDecl, type FrontendIn, type FrontendOut } from "@hx-aioa/protocol";
import { aroundUi, resetUi, runUi } from "./ui-aop";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}
const FE = "ui.plugin.frontend";
const BR = "ui.plugin.bridge";
const decl: FrontendDecl = { id: "acme.demo.app", title: "演示", slot: "space.page", entry: "web/index.html", fallback: "acme.demo.page" };
const base: FrontendIn = { plugin: "acme.demo", decl, slot: "space.page", caps: ["ui.webview"], version: "1.2.0", perms: ["net:img.example.com"] };
const run = (i: FrontendIn) => runUi<FrontendIn, FrontendOut>(FE, i, pluginFrontend);

// core: 声明 + 能力 + 部署带包 → frame; 缺一样回落 fallback; 没声明回空串 (原界面)
const f = run(base);
ok(f.kind === "frame" && f.src === "/plugin-web/acme.demo/1.2.0/index.html" && f.sandbox === "allow-scripts", "core 画 frame, 地址带版本");
ok(f.kind === "frame" && f.csp.includes("img-src 'self' data: blob: https://img.example.com") && f.csp.includes("connect-src 'none'") && !f.csp.includes("allow-same-origin"), "CSP 按 net: 放行图片, 不许外连");
ok(run({ ...base, caps: [] }).kind === "views" && (run({ ...base, caps: [] }) as { view: string }).view === "acme.demo.page", "端不支持 ui.webview 回落 fallback");
ok(run({ ...base, version: undefined }).kind === "views", "这次部署没带前端包回落");
ok((run({ ...base, decl: null }) as { view: string }).view === "", "没声明 = 原界面");
ok(run({ ...base, slot: "app.page" }).kind === "views", "插槽不对不画");

// 挂一层 around 能改结果: 强制回落 (比如某账号不想要自带前端)
const off1 = aroundUi<FrontendIn, FrontendOut>(FE, (jp, next) => (jp.input.plugin === "acme.demo" ? { kind: "views", view: "acme.demo.lite" } : next()));
ok((run(base) as { view: string }).view === "acme.demo.lite", "around 改了结果");
ok(run({ ...base, plugin: "other.x", decl: { ...decl, id: "other.x.app" } }).kind === "frame", "别的插件照常走 core");

// 第二个插件的条件短路与第一个共存; 后登记的在外层, 能改入参给里层
const off2 = aroundUi<FrontendIn, FrontendOut>(FE, (jp, next) => (jp.input.plugin === "other.x" ? { kind: "views", view: "other.x.page" } : next()));
ok((run(base) as { view: string }).view === "acme.demo.lite", "两个条件短路共存: 第一个仍生效");
ok((run({ ...base, plugin: "other.x" }) as { view: string }).view === "other.x.page", "两个条件短路共存: 第二个也生效");
const off3 = aroundUi<FrontendIn, FrontendOut>(FE, (jp, next) => next({ ...jp.input, plugin: jp.input.plugin === "alias.y" ? "other.x" : jp.input.plugin }));
ok((run({ ...base, plugin: "alias.y" }) as { view: string }).view === "other.x.page", "外层改入参, 里层看到改过的");
// 一层抛错只跳过它自己
const warn = console.warn;
console.warn = () => undefined;
const off4 = aroundUi<FrontendIn, FrontendOut>(FE, () => {
  throw new Error("坏切面");
});
ok((run(base) as { view: string }).view === "acme.demo.lite", "坏切面跳过, 里层照常");
console.warn = warn;
for (const off of [off1, off2, off3, off4]) off();
ok(run(base).kind === "frame", "注销后回到 core");
let threw = false;
try {
  aroundUi("msg.send" as never, (_jp, next) => next());
} catch {
  threw = true;
}
ok(threw, "服务端切点不能在客户端挂");

// 桥: 边界解析不信任 iframe
const call = (path: string) => parseFrameMsg({ ch: FRAME_CH, t: "call", id: 1, method: "GET", path, extra: "丢掉" });
ok(call("/api/v1/demo/list") && !("extra" in call("/api/v1/demo/list")!), "多余字段不带进宿主");
ok(parseFrameMsg({ ch: "x", t: "ready" }) === null && parseFrameMsg({ ch: FRAME_CH, t: "call", id: 0, method: "GET", path: "/a" }) === null && parseFrameMsg({ ch: FRAME_CH, t: "call", id: 1, method: "PATCH", path: "/a" }) === null, "频道, id, 方法不对都丢");
ok(parseFrameMsg({ ch: FRAME_CH, t: "toast", kind: "ok", text: "x".repeat(501) }) === null && parseFrameMsg("ready") === null, "超长与非对象丢掉");

const allow = frontendAllow(["/api/v1/demo/list", "/api/v1/demo/x/mark", "/api/v1/demo/{id}"]);
ok(allow.length === 1 && allow[0] === "/api/v1/demo/", `前缀按段取公共部分: ${allow}`);
ok(frontendAllow(["/api/v1/demo/a", "/api/v1/other/b"]).length === 0, "公共前缀短于 /api/v1/<名字>/ 一个也不放");
const bridge = (msg: BridgeIn["msg"]) => runUi<BridgeIn, BridgeOut>(BR, { plugin: "acme.demo", allow, msg }, pluginBridge);
ok(bridge(call("/api/v1/demo/list")!).ok, "本插件接口放行");
for (const p of ["/api/v1/auth/logout", "/api/v1/demo/../auth/x", "/api/v1/demo/a%2f..", "/api/v1/demo//x", "/api/v1/demo/x?y=1"]) ok(!bridge(call(p)!).ok, `拦 ${p}`);
ok(!bridge({ ch: FRAME_CH, t: "act", id: 2, view: "other.x.page", action: "go" }).ok && bridge({ ch: FRAME_CH, t: "act", id: 2, view: "acme.demo.page", action: "go" }).ok, "act 只许本插件界面");
ok(!bridge({ ch: FRAME_CH, t: "nav", href: "https://evil.example" }).ok && bridge({ ch: FRAME_CH, t: "nav", href: "#/chat" }).ok, "nav 只许站内");
const offB = aroundUi<BridgeIn, BridgeOut>(BR, (jp, next) => (jp.input.msg.t === "toast" ? { ok: false, error: "本部署不许插件弹提示" } : next()));
ok(!bridge({ ch: FRAME_CH, t: "toast", kind: "ok", text: "hi" }).ok && bridge(call("/api/v1/demo/list")!).ok, "桥切面可再收紧, 不影响别的消息");
offB();
resetUi(BR);
ok(frontendCsp(["net:evil.com; script-src *"]).includes("img-src 'self' data: blob:;"), "权限里夹带的指令不进 CSP");

// 清单: 要 ui.webview, fallback 是本插件界面, entry 在 web/ 下
const man = (c: Record<string, unknown>, perms = ["ui.webview"]) => ({ id: "acme.demo", name: "演示", summary: "演示插件", version: "1.0.0", icon: "tv", category: ["媒体"], author: "acme", readme: "README.md", prompt: "prompt.md", group: { title: "演示" }, api: "2", server: true, tenancy: { audience: "all", data: "own" }, engines: { aioa: "^2", web: ">=1312" }, clients: ["web"], permissions: perms, contributes: { views: [{ id: "acme.demo.page" }], frontends: [{ ...decl, ...c }] } });
const errs = (m: unknown) => checkManifest(m, {}).errors.join("; ");
ok(!/frontends/.test(errs(man({}))), `合法清单: ${errs(man({}))}`);
ok(/ui\.webview/.test(errs(man({}, []))), "没有 ui.webview 报错");
ok(/fallback/.test(errs(man({ fallback: "acme.demo.none" }))), "fallback 不是本插件界面报错");
ok(/entry/.test(errs(man({ entry: "../x.html" }))) && /entry/.test(errs(man({ entry: "web/a.js" }))), "entry 只许 web/ 下的 .html");
ok(/slot/.test(errs(man({ slot: "overview.card" }))), "只许整页插槽");
console.log("ui-aop / plugin-frontend 自测通过");
