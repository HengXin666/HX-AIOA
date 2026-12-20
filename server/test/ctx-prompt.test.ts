import assert from "node:assert/strict";
import { test } from "node:test";
import { CLI_VERSION, CTX_PRODUCT_PROMPT, CTX_PRODUCT_TITLE, CTX_PRODUCTS, type CtxProduct, type Project, type PromptId } from "@hx-aioa/protocol";
import { setupGuide } from "../src/agent-setup-page";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { DEFAULT_BOOK, type PromptBook } from "../src/prompts/book";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #321 E2: 接入语钉 CLI 版本并给校验 sha256 的安装命令, 按权限生成; #413: 按产品取提示词
const WS = "w:team";
const ISSUER = "u_in";
const proj = (id: string): Project => ({ id, workspace: WS, name: "产品组", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

async function post(perms: string[], name: string, extra: Record<string, unknown> = {}, prompts: PromptBook = DEFAULT_BOOK) {
  const t = chatCore([ISSUER]);
  Object.assign(t.core, { ctx: new CtxService(t.sql, null, () => t.core), config: { settings: async () => ({}) }, prompts });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  const r = await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "POST", "/api/v1/ctx-grants", { kind: "local", name, scope: { kind: "project", id: "j:a" }, perms, ...extra });
  return { ...r, core: t.core };
}
// #534: 颁发只回一句话接入, 正文在网页指引里按令牌现算
async function issue(perms: string[], name: string, extra?: Record<string, unknown>, prompts?: PromptBook): Promise<string> {
  const r = await post(perms, name, extra, prompts);
  const token = r.body.token as string;
  assert.equal(r.body.prompt, `帮我按照 https://hub.test/agent-setup/${token} 严格操作`);
  const g = await setupGuide(r.core, "https://aioa.test", token, null);
  assert.ok(g);
  return g.text;
}

test("接入语: 钉版本的安装命令带 sha256 校验; 没有 send 不提回帖, 没有 listen 不提监听", async () => {
  const full = await issue(["read", "listen", "send"], "全权");
  assert.ok(full.includes(`hxaioa ${CLI_VERSION}`));
  assert.ok(full.includes("sha256sum -c"));
  assert.ok(full.includes("hxaioa ctx login "));
  assert.ok(full.includes("hxaioa ctx send"));
  assert.ok(full.includes("hxaioa ctx listen"));
  const ro = await issue(["read"], "只读");
  assert.ok(ro.includes(`hxaioa ${CLI_VERSION}`));
  assert.ok(!ro.includes("send"));
  assert.ok(!ro.includes("listen"));
  assert.ok(ro.includes("hxaioa ctx read"));
});

// 有专用写法的产品各认一句; 其余走通用写法, 开头写产品名 (#571)
const MARK: Partial<Record<CtxProduct, string>> = { claude: "CLAUDE.md", codex: "codex exec -", dsh: "dsh headless", omp: "omp --help" };

test("接入语按产品 (#413 #571): 有专用写法的出自己那条, 其余走通用写法并带上产品名; 都带令牌, 范围与权限条件", async () => {
  for (const product of CTX_PRODUCTS) {
    const p = await issue(["read", "listen", "send"], product, { product });
    const own = MARK[product];
    if (own) assert.ok(p.includes(own), `${product} 用了自己的接入语`);
    else if (product === "other") assert.ok(p.startsWith("你是外接机器人"), "其他 Agent 不写产品名");
    else assert.ok(p.startsWith(`帮我在 ${CTX_PRODUCT_TITLE[product]} 里接入`), `${product} 通用写法带产品名`);
    assert.ok(p.includes("hxaioa ctx login https://") && /hxc_[\w-]+/.test(p), `${product} 带令牌`);
    assert.ok(p.includes('项目 "产品组"'), `${product} 写明范围`);
    assert.ok(p.includes(`hxaioa ${CLI_VERSION}`), `${product} 钉版本`);
    assert.doesNotMatch(p, /你的职责|只给你一个人|外传/, `${product} 不交代任务, 不解释令牌`);
    const ro = await issue(["read"], `${product}-ro`, { product });
    assert.ok(!ro.includes("ctx listen") && !ro.includes("ctx send"), `${product} 只读不提监听与回帖`);
  }
});

test("接入语按产品 (#413): 不传 product 与 other 同一条 (ctx-grant); 不认识的产品 400", async () => {
  const plain = await issue(["read", "listen", "send"], "旧客户端");
  const other = await issue(["read", "listen", "send"], "旧客户端", { product: "other" });
  assert.equal(plain.replace(/hxc_[\w-]+/, ""), other.replace(/hxc_[\w-]+/, ""));
  await assert.rejects(post(["read"], "乱写", { product: "notepad" }), { status: 400 });
});

test("接入语按产品 (#413): 改了某产品的提示词, 新颁发的接入语跟着变", async () => {
  const book: PromptBook = { text: (id: PromptId) => (id === CTX_PRODUCT_PROMPT.codex ? "改过的 {{name}} {{token}} {{scope}}" : DEFAULT_BOOK.text(id)) };
  const p = await issue(["read"], "改过", { product: "codex" }, book);
  assert.match(p, /^改过的 改过 hxc_[\w-]+ 项目 "产品组"$/);
  assert.ok((await issue(["read"], "没改", { product: "claude" }, book)).includes("CLAUDE.md"));
});

test("用户触发的云 Agent (#534): 临时令牌, 轮询等活, 办完自行结束; 用服务端定义的那份指引, 乱写种类拒收", async () => {
  const p = await issue(["read", "listen", "send"], "Hark", { kind: "cloud-user", product: "claude" });
  assert.ok(p.includes("持久工具") && p.includes("HXAIOA_HOME") && p.includes("hxaioa ctx send"), "云 Agent 指引, 产品不影响");
  assert.ok(p.includes("hxaioa ctx listen --poll") && p.includes("hxaioa ctx done"));
  await assert.rejects(post(["read"], "乱写种类", { kind: "cloud-poll" }), { status: 400 });
  const r = await post(["read"], "种类", { kind: "cloud-user" });
  assert.equal(r.body.grant.kind, "cloud-user");
  assert.equal((await post(["read"], "默认")).body.grant.kind, "local");
});

test("云 Agent 选产品 (#571): 用户触发按 CLOUD_PRODUCTS 收并存下, 网页标题带产品名, 兜底的其他不写; 本地才有的产品拒收", async () => {
  const r = await post(["read", "listen", "send"], "云产品", { kind: "cloud-user", product: "manus" });
  assert.equal(r.body.grant.product, "manus");
  const g = await setupGuide(r.core, "https://aioa.test", r.body.token as string, null);
  assert.equal(g?.product, "Manus");
  assert.ok(g?.text.startsWith("## 令牌权限"), "产品名在页标题 (#657), 正文直接从权限开始, 没有自我介绍 (#659)");
  const other = await issue(["read", "listen", "send"], "云其他", { kind: "cloud-user", product: "other" });
  assert.ok(other.startsWith("## 令牌权限"), "其他云 Agent 同一份正文");
  await assert.rejects(post(["read"], "本地产品", { kind: "cloud-user", product: "codex" }), { status: 400 });
  await assert.rejects(post(["read"], "云产品给本地", { product: "manus" }), { status: 400 });
});

test("所有种类都带任务 (#693): 本地与用户触发的任务原话存在授权上, 网页指引里原样嵌入; 不写就没有任务段", async () => {
  const r = await post(["read"], "存", { task: "整理纪要" });
  assert.equal(r.body.grant.task, "整理纪要");
  assert.match(await issue(["read", "listen", "send"], "用户触发", { kind: "cloud-user", task: "整理纪要" }), /整理纪要/);
  assert.doesNotMatch(await issue(["read", "listen", "send"], "不写", { kind: "cloud-user" }), /整理纪要/);
});

test("网页指引 (#534): 认不出或已吊销的凭据给不出指引", async () => {
  const r = await post(["read"], "吊销");
  assert.equal(await setupGuide(r.core, "https://aioa.test", "hxc_nope", null), null);
  assert.equal(await setupGuide(r.core, "https://aioa.test", "random", null), null);
});

test("接入进度 (#653): 打开接入链接记进授权 opened, 只记第一次, 经授权读接口下发", async () => {
  const r = await post(["read", "send"], "进度");
  const token = r.body.token as string;
  const id = (r.body.grant as { id: string }).id;
  assert.equal((r.body.grant as { opened?: number }).opened, undefined, "颁发时还没打开");
  await setupGuide(r.core, "https://aioa.test", token, "curl/8");
  const first = r.core.ctx.store.grant(id)!.opened;
  assert.ok(first && first > 0);
  await setupGuide(r.core, "https://aioa.test", token, null);
  assert.equal(r.core.ctx.store.grant(id)!.opened, first, "再打开不改");
  const list = await call(r.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", "/api/v1/ctx-grants");
  assert.equal((list.body.grants as { id: string; opened?: number }[]).find((g) => g.id === id)?.opened, first);
});
