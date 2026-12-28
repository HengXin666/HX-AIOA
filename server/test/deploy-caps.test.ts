import assert from "node:assert/strict";
import { test } from "node:test";
import { CAP_CF_QUOTA, CAP_MAIL_INGRESS, type DeployCaps } from "@hx-aioa/protocol";
import { DEPLOY_ROUTES, capOn, deployCaps } from "../src/deploy-caps";

// #1480 部署能力表: 同一份 server 在 CF 与 docker 上能做什么, 经切点 deploy.caps, 插件可改
type Advice = { plugin: string; run: (x: unknown, next: () => Promise<DeployCaps>) => Promise<DeployCaps> };
const CF_ENV = { DRIVE: {}, CFD_ORIGIN: "https://d", CFD_TOKEN: "t", CF_API_TOKEN: "a", CF_ACCOUNT_ID: "b", FILES: {}, WORKFLOW_DB: {}, REVIEW_DB: {}, TEMP_MAIL_DB: {}, CF_VERSION_METADATA: { id: "v" } };
// gen-docker-config 转出的配置: 没有 DRIVE / 版本元数据, CF 变量不声明, 空密钥是空串
const DOCKER_ENV = { DEPLOY_TARGET: "docker", FILES: {}, WORKFLOW_DB: {}, REVIEW_DB: {}, TEMP_MAIL_DB: {}, CF_API_TOKEN: "" };
const coreOf = (env: object, advices: Advice[] = []) => ({ env, l2a: { aspects: (p: string) => (p === "deploy.caps" ? advices : []) } }) as never;
const on = (c: DeployCaps) => Object.fromEntries(c.caps.map((x) => [x.id, x.on]));

test("CF: 绑定齐全时每项都开, 目标 cf; 没配额度凭据时额度面板关并说原因", async () => {
  const caps = await deployCaps(coreOf(CF_ENV));
  assert.equal(caps.target, "cf");
  assert.ok(caps.caps.every((c) => c.on && c.why), JSON.stringify(caps));
  const bare = await deployCaps(coreOf({ ...CF_ENV, CF_API_TOKEN: undefined }));
  const quota = bare.caps.find((c) => c.id === CAP_CF_QUOTA)!;
  assert.equal(quota.on, false);
  assert.match(quota.why, /CF_API_TOKEN/);
});

test("docker: 邮件入站, 网盘, 额度面板只在 CF; 附件与三个库存在数据目录", async () => {
  const caps = await deployCaps(coreOf(DOCKER_ENV));
  assert.equal(caps.target, "docker");
  assert.deepEqual(on(caps), { [CAP_MAIL_INGRESS]: false, drive: false, [CAP_CF_QUOTA]: false, "sql.meter": true, files: true, "workflow.db": true, "review.db": true, "mail.db": true, version: false });
  for (const id of [CAP_MAIL_INGRESS, "drive", CAP_CF_QUOTA]) assert.match(caps.caps.find((c) => c.id === id)!.why, /^只在 CF/);
  assert.match(caps.caps.find((c) => c.id === "files")!.why, /数据目录/);
  assert.equal(await capOn(coreOf(DOCKER_ENV), CAP_CF_QUOTA), false);
  assert.equal(await capOn(coreOf(CF_ENV), CAP_CF_QUOTA), true);
});

test("插件经切点打开自托管的邮件入站, 也能加自己的一项; 其余照 core:", async () => {
  const mail: Advice = { plugin: "p.mail", run: async (_x, next) => ((r) => ({ ...r, caps: r.caps.map((c) => (c.id === CAP_MAIL_INGRESS ? { ...c, on: true, why: "插件转发收信" } : c)) }))(await next()) };
  const extra: Advice = { plugin: "p.extra", run: async (_x, next) => ((r) => ({ ...r, caps: [...r.caps, { id: "p.extra.sync", name: "同步", on: true, why: "插件自己的" }] }))(await next()) };
  const caps = await deployCaps(coreOf(DOCKER_ENV, [mail, extra]));
  assert.equal(on(caps)[CAP_MAIL_INGRESS], true);
  assert.equal(on(caps)["p.extra.sync"], true);
  assert.equal(on(caps)[CAP_CF_QUOTA], false);
});

test("接口只给部署主人: 母号令牌与母号账号能读, 子号 403", async () => {
  const r = DEPLOY_ROUTES[0]!;
  const call = (who: object) => r.handler({ core: coreOf(DOCKER_ENV), who, url: new URL("http://x"), params: [], req: new Request("http://x") } as never) as Promise<Response>;
  assert.equal((await call({ owner: true })).status, 200);
  assert.equal((await call({ owner: true, user: { role: "owner" } })).status, 200);
  assert.equal((await call({ owner: true, user: { role: "member" } })).status, 403);
  assert.equal(((await (await call({ owner: true })).json()) as DeployCaps).target, "docker");
});
