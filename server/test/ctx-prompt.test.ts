import assert from "node:assert/strict";
import { test } from "node:test";
import { CLI_VERSION, CTX_PRODUCT_PROMPT, CTX_PRODUCTS, type CtxProduct, type Project, type PromptId } from "@hx-aioa/protocol";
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
  return call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "POST", "/api/v1/ctx-grants", { name, scope: { kind: "project", id: "j:a" }, perms, ...extra });
}
const issue = async (perms: string[], name: string, extra?: Record<string, unknown>, prompts?: PromptBook) => (await post(perms, name, extra, prompts)).body.prompt as string;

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

const MARK: Record<CtxProduct, string> = { claude: "CLAUDE.md", codex: "codex exec -", dsh: "dsh headless", omp: "omp --help", hark: "HXAIOA_HOME", other: "后台循环" };

test("接入语按产品 (#413): 每个产品出自己的那条, 都带令牌, 范围与权限条件", async () => {
  const seen = new Set<string>();
  for (const product of CTX_PRODUCTS) {
    const p = await issue(["read", "listen", "send"], product, { product });
    assert.ok(p.includes(MARK[product]), `${product} 用了自己的接入语`);
    assert.ok(p.includes("hxaioa ctx login https://") && /hxc_[\w-]+/.test(p), `${product} 带令牌`);
    assert.ok(p.includes('项目 "产品组"'), `${product} 写明范围`);
    assert.ok(p.includes(`hxaioa ${CLI_VERSION}`), `${product} 钉版本`);
    seen.add(p.replace(/hxc_[\w-]+/, ""));
    const ro = await issue(["read"], `${product}-ro`, { product });
    assert.ok(!ro.includes("ctx listen") && !ro.includes("ctx send"), `${product} 只读不提监听与回帖`);
  }
  assert.equal(seen.size, CTX_PRODUCTS.length);
});

test("接入语按产品 (#413): 不传 product 与 other 同一条 (ctx-grant); 不认识的产品 400", async () => {
  const plain = await issue(["read", "listen", "send"], "旧客户端");
  const other = await issue(["read", "listen", "send"], "旧客户端", { product: "other" });
  assert.equal(plain.replace(/hxc_[\w-]+/, ""), other.replace(/hxc_[\w-]+/, ""));
  await assert.rejects(post(["read"], "乱写", { product: "cursor" }), { status: 400 });
});

test("接入语按产品 (#413): 改了某产品的提示词, 新颁发的接入语跟着变", async () => {
  const book: PromptBook = { text: (id: PromptId) => (id === CTX_PRODUCT_PROMPT.codex ? "改过的 {{name}} {{token}} {{scope}}" : DEFAULT_BOOK.text(id)) };
  const p = await issue(["read"], "改过", { product: "codex" }, book);
  assert.match(p, /^改过的 改过 hxc_[\w-]+ 项目 "产品组"$/);
  assert.ok((await issue(["read"], "没改", { product: "claude" }, book)).includes("CLAUDE.md"));
});
