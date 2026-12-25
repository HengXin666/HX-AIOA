import assert from "node:assert/strict";
import { after, test } from "node:test";
import manifest from "../src/cloud-agent/manifest.json";
import { WakeLab } from "./wake-harness";

// 插件进去空白 (#1460): 私有源放行时存下的快照比部署里的清单旧, 内核按快照登记挂载, 云 Agent 空间整页 (cloud-agent.space) 就没了, 端上当普通面板画
const lab = new WakeLab();
after(() => lab.close());
const A = "client=android&cb=1200";
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ID = manifest.id;
type Mount = { id: string; host?: string };
type Listed = { id: string; version: string; allowed?: { source?: string; private?: boolean } };

// 线上形态: 内置迁移早就做完, 云 Agent 是私有源旧版快照 (没有 mounts), 主人启用着
async function staleRow(perms?: string[]): Promise<void> {
  const { mounts: _m, ...rest } = manifest.contributes as Record<string, unknown>;
  const old = { ...manifest, version: "2.3.0", contributes: rest, ...(perms ? { permissions: perms } : {}) };
  const row = { meta: { id: ID, version: "2.3.0", name: manifest.name, by: "owner", at: 1, source: "owner-private", private: true }, manifest: old, prompt: "" };
  await lab.raw([`DELETE FROM plugin_allow WHERE id = ${q(ID)}`, `INSERT INTO plugin_allow (id, body) VALUES (${q(ID)}, ${q(JSON.stringify(row))})`, `INSERT OR IGNORE INTO plugin_enable (uid, id, at) VALUES ('owner', ${q(ID)}, 1)`]);
}

async function look(): Promise<{ hosts: (string | undefined)[]; entry: Listed | undefined }> {
  const [m, l] = await lab.api([{ path: `/api/v1/plugin-contrib/mounts?${A}` }, { path: `/api/v1/plugins?${A}` }]);
  const hosts = (m!.body as { items: Mount[] }).items.filter((x) => x.id.startsWith(ID)).map((x) => x.host);
  return { hosts, entry: (l!.body as { plugins: Listed[] }).plugins.find((p) => p.id === ID) };
}

test("私有源旧快照, 权限没变: 唤醒后升到部署清单, 主人拿到云 Agent 整页与页头动作挂载, 源与私有标记不动", async () => {
  await lab.api([{ path: `/api/v1/plugins?${A}` }]);
  await staleRow();
  lab.deploy("v-new");
  for (let i = 0; i < 2; i++) {
    const { hosts, entry } = await look();
    console.log(`唤醒 ${i}: 云 Agent 挂载 ${JSON.stringify(hosts)} 版本 ${entry?.version}`);
    assert.deepEqual(hosts, ["cloud-agent.space", "dispatch.stats", "dispatch.fails", "receipt.stats"]);
    assert.equal(entry?.version, manifest.version);
    assert.equal(entry?.allowed?.source, "owner-private");
    assert.equal(entry?.allowed?.private, true);
  }
});

test("私有源旧快照, 权限变了: 不自动升, 照旧等主人放行 (信任门不动)", async () => {
  await staleRow(["net:example.com"]);
  lab.deploy("v-perm");
  const { hosts, entry } = await look();
  assert.deepEqual(hosts, []);
  assert.equal(entry?.version, "2.3.0");
});
