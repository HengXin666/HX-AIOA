import assert from "node:assert/strict";
import { after, test } from "node:test";
import { BGM_PLUGIN, DRIVE_PLUGIN, GITHUB_PLUGIN, HOSTS_PLUGIN, HXOA_KIND_ADMIN, MAIL_PLUGIN } from "@hx-aioa/protocol";
import bgm from "../../plugins/hengxin666.bgm/plugin.json";
import drive from "../../plugins/hengxin666.drive/plugin.json";
import github from "../../plugins/hengxin666.github/plugin.json";
import hosts from "../../plugins/hengxin666.hosts/plugin.json";
import mail from "../../plugins/hengxin666.mail/plugin.json";
import { builtinRow } from "../src/plugins/builtins";
import { WakeLab, readers, type Wake } from "./wake-harness";

// #1416 线上的唤醒: 插件白名单与启用是真数据, 有开着提醒的 hxoa 管理接入 (boot 的盯梢指纹要问内核), 账号与网关接入各 K 行。
// 改前每次唤醒 init 读 内核整表 (plugin_allow / plugin_enable / plugin_choice) + 旧安装表 + 账号表 + 网关联表 (同一份数据 170 行); 改后只剩 schema_ver 一行, 时间索引一行与两个 KV 键

const K = 40;
const OWNER = "u_owner";
const BUILTINS: [string, unknown][] = [[GITHUB_PLUGIN, github], [BGM_PLUGIN, bgm], [MAIL_PLUGIN, mail], [HOSTS_PLUGIN, hosts], [DRIVE_PLUGIN, drive]];
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
// 唤醒 init 读行上限: schema_ver 1 + 近 31 分钟发送的时间索引探一行 + KV 2 (prompt_overrides, todo_remind_planned)
const CAP = 4;

const lab = new WakeLab();
after(() => lab.close());

function liveData(): string[] {
  const now = Date.now();
  const out = ["DELETE FROM plugin_allow", "DELETE FROM plugin_enable", "DELETE FROM plugin_choice", "DELETE FROM plugin_pick", "DELETE FROM p_hengxin666_hxoa_conn"];
  out.push(`INSERT INTO acct_user (id, name, body, pass) VALUES (${q(OWNER)}, 'owner', ${q(JSON.stringify({ id: OWNER, name: "owner", display: "主人", role: "owner", status: "active", created: now }))}, 'h')`);
  for (const [id, raw] of BUILTINS) {
    out.push(`INSERT INTO plugin_allow (id, body) VALUES (${q(id)}, ${q(JSON.stringify(builtinRow(raw, now)))})`);
    for (let i = 0; i < 8; i++) out.push(`INSERT INTO plugin_enable (uid, id, at) VALUES (${q(i ? `x${i}` : OWNER)}, ${q(id)}, ${now})`);
  }
  for (const f of ["seeded", "builtin:hengxin666.github", "builtin:hengxin666.gh", "builtin:hengxin666.todo", "builtin:hengxin666.bgm", "builtin:hengxin666.mail", "builtin:hengxin666.hosts", "builtin:hengxin666.drive"]) {
    out.push(`INSERT OR IGNORE INTO plugin_flag (k, v) VALUES (${q(f)}, '1')`);
  }
  for (let i = 1; i < K; i++) out.push(`INSERT INTO acct_user (id, name, body, pass) VALUES ('x${i}', 'm${i}', ${q(JSON.stringify({ id: `x${i}`, name: `m${i}`, display: `m${i}`, role: "member", status: "active", created: now }))}, 'h')`);
  // 网关接入 K 条, 都开着后台提醒, 一周内发过但近 31 分钟没发 (线上空闲时的常态)
  for (let i = 0; i < K; i++) {
    out.push(`INSERT INTO p_hengxin666_cloud_agent_gateway (id, name, base, token, at, u, notify) VALUES ('g${i}', 'g', 'https://g', 't', ${now}, ${q(OWNER)}, 1)`);
    out.push(`INSERT INTO p_hengxin666_cloud_agent_sent (gateway, message_id, text, at) VALUES ('g${i}', 'm${i}', 't', ${now - 86_400_000})`);
  }
  out.push(`INSERT INTO p_hengxin666_hxoa_conn (id, name, base, token, at, kind, u, watch) VALUES ('c1', 'w', 'https://h', 't', ${now}, ${q(HXOA_KIND_ADMIN)}, ${q(OWNER)}, 1)`);
  return out;
}

const total = (w: Wake) => w.read;

test(`线上形态 (插件真数据, hxoa 盯梢开着, 每表 ${K} 行): 已迁移库每次唤醒 init 读 <= ${CAP} 行, 写 0`, async () => {
  await lab.wake();
  await lab.raw(liveData());
  // 绕过缓存直接写的库: 换一次部署让稳定结果作废, 等同线上数据由真实写入产生
  lab.deploy("v1-live");
  await lab.wake();
  await lab.wake();
  const w = await lab.wake();
  console.log(`稳态唤醒 init: 读 ${w.read} 行, 写 ${w.written} 行\n  ${readers(w).join("\n  ")}`);
  console.log(w.rows.filter((r) => /SELECT.*(plugin|hxoa)/.test(r.stmt)).map((r) => `${r.r} x${r.n} ${r.stmt.slice(0, 100)}`).join("\n"));
  assert.ok(total(w) <= CAP, `读 ${w.read} 行:\n${readers(w).join("\n")}`);
  assert.equal(w.written, 0);
});

test("别的版本改了库 (换部署): 下一次唤醒重读白名单与启用, 内核看到的是库里的新状态, 再下一次回到上限内", async () => {
  await lab.raw([`DELETE FROM plugin_enable WHERE uid = ${q(OWNER)} AND id = ${q(BGM_PLUGIN)}`]);
  lab.deploy("v2");
  const w = await lab.wake();
  assert.ok(w.rows.some((r) => /FROM plugin_enable/.test(r.stmt) && r.r === BUILTINS.length * 8 - 1), readers(w).join("\n"));
  await lab.wake();
  const s = await lab.wake();
  assert.ok(s.read <= CAP, readers(s).join("\n"));
});
