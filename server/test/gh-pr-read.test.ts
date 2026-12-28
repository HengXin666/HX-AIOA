import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiFail } from "@hx-aioa/protocol";
import { GH_PR_READ_ASPECTS } from "../src/gh/pr-read";

// GitHub 授权插件在 vcs.pr.read / vcs.pr.file.read 上的一层 (#2273): 授权了, 启用了且仓库放行了才读, 否则交给下一层
const PR = { title: "修重试", body: null, user: { login: "foo" }, head: { sha: "h1" }, base: { sha: "b0" }, draft: false, html_url: "https://github.com/o/r/pull/7" };
const FILE = { filename: "a.ts", status: "removed", additions: 0, deletions: 3, patch: "@@ -1,3 +0,0 @@\n-a\n-b\n-c" };
const calls: string[] = [];
const replies: Record<string, unknown> = {
  "/repos/o/r/pulls/7": PR,
  "/repos/o/r/compare/b0...h1": { files: [FILE, { filename: "n.ts", previous_filename: "o.ts", status: "renamed", additions: 0, deletions: 0 }] },
  "/repos/o/r/pulls/7/files?per_page=100&page=1": [FILE],
  "/repos/o/r/contents/src/%E4%B8%AD.ts?ref=h1": { type: "file", encoding: "base64", content: Buffer.from("第一行\n第二行").toString("base64") },
};
const svc = {
  auth: () => ({ login: "hx" }),
  ensureRepo: async (repo: string) => (repo === "o/r" ? undefined : Promise.reject(new Error("不在允许的仓库里"))),
  call: async (path: string) => {
    calls.push(path);
    if (!(path in replies)) throw new ApiFail(404, "github", "GitHub 404: Not Found");
    return { status: 200, body: replies[path] };
  },
};
const hub = { of: () => svc };
const ctx = { core: () => ({ l2a: { on: () => true } }) };

test("读 PR: 给了 base 按 base...head 比, 没给按 PR 文件列表; 状态与改名照 GitHub 换", async () => {
  const read = GH_PR_READ_ASPECTS["vcs.pr.read"]!;
  const next = async () => ({ meta: null, files: [], truncated: false });
  const got = await read(hub as never, { point: "vcs.pr.read", input: { uid: "u", repo: "o/r", number: 7, base: "b0", head: "h1" } }, next, ctx as never);
  assert.deepEqual(got.meta, { title: "修重试", body: "", author: "foo", head: "h1", base: "b0", draft: false, url: PR.html_url });
  assert.deepEqual(got.files, [{ path: "a.ts", status: "deleted", patch: FILE.patch, added: 0, removed: 3 }, { path: "n.ts", status: "renamed", prev: "o.ts", added: 0, removed: 0 }]);
  calls.length = 0;
  const all = await read(hub as never, { point: "vcs.pr.read", input: { uid: "u", repo: "o/r", number: 7, head: "h1" } }, next, ctx as never);
  assert.equal(all.files.length, 1);
  assert.deepEqual(calls, ["/repos/o/r/pulls/7", "/repos/o/r/pulls/7/files?per_page=100&page=1"]);
  assert.equal((await read(hub as never, { point: "vcs.pr.read", input: { uid: "u", repo: "o/别的", number: 7, head: "h1" } }, next, ctx as never)).meta, null, "仓库没放行交给下一层");
});

test("读文件: base64 解成原文, 路径逐段编码; 没有这个文件不给 text", async () => {
  const file = GH_PR_READ_ASPECTS["vcs.pr.file.read"]!;
  const next = async () => ({});
  assert.deepEqual(await file(hub as never, { point: "vcs.pr.file.read", input: { uid: "u", repo: "o/r", ref: "h1", path: "src/中.ts" } }, next, ctx as never), { text: "第一行\n第二行" });
  assert.deepEqual(await file(hub as never, { point: "vcs.pr.file.read", input: { uid: "u", repo: "o/r", ref: "h1", path: "nope.ts" } }, next, ctx as never), {});
});
