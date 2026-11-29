import assert from "node:assert/strict";
import { test } from "node:test";
import { GITHUB_ROUTES } from "../src/github/api";

// #188: GitHub 读接口给主人授权的成员看, 没授权的成员 403; 授权名单只主人能改
const repos = GITHUB_ROUTES.find((r) => r.method === "GET" && r.re.test("/api/v1/github/repos"))!;
const viewers = GITHUB_ROUTES.find((r) => r.method === "PUT" && r.re.test("/api/v1/github/viewers"))!;
const member = (id: string) => ({ owner: false, key: { id: "k", scopes: [] }, member: { user: { id, role: "member" } } });

test("GitHub 读接口: 没授权的成员 403", async () => {
  const url = new URL("https://x/api/v1/github/repos");
  const core = { config: { githubViewers: async () => ["u_ok"] } };
  const r = await repos.handler({ req: new Request(url), url, params: [], who: member("u_no"), core } as never);
  assert.equal(r.status, 403);
});

test("GitHub 授权名单: 只留存在的成员, 去重", async () => {
  let saved: string[] = [];
  const url = new URL("https://x/api/v1/github/viewers");
  const core = { users: { get: (id: string) => (id === "u_a" ? { id } : null) }, config: { githubViewers: async () => saved, saveGithubViewers: async (l: string[]) => void (saved = l) } };
  const req = new Request(url, { method: "PUT", body: JSON.stringify({ users: ["u_a", "u_a", "u_ghost"] }) });
  const r = await viewers.handler({ req, url, params: [], who: { owner: true }, core } as never);
  assert.deepEqual(await r.json(), { users: ["u_a"] });
  assert.equal(viewers.need, "owner");
});
