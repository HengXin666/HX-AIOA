import assert from "node:assert/strict";
import { test } from "node:test";
import { Accounts } from "../src/accounts/service";
import { memSql } from "./sql";

// #321 L1: 登录失败限流按 用户名 + IP 计, 陌生人锁不住主人; 同一用户名全局阈值高得多, IP 换名字喷洒也会被限
// #330: 30 天内从某 IP 登录成功过该账号, 这个 IP 不受用户名全局阈值限制
const NAME = "owner";
const OWNER_IP = "203.0.113.1";
const STRANGER = "198.51.100.7";
const PER_PAIR = 10;
const NAME_WIDE = 100;
const NOW = 1_763_712_000_000;
const DAY = 86_400_000;
const blocked = async (a: Accounts, name: string, ip: string, now = NOW) => {
  try {
    await a.checkThrottle(name, ip, now);
    return false;
  } catch {
    return true;
  }
};
const flood = (a: Accounts, from = 0, to = NAME_WIDE, now = NOW) => {
  for (let i = from; i < to; i++) a.recordFail(NAME, `10.0.${i >> 8}.${i & 255}`, now);
};

test("陌生 IP 输错只锁它自己, 主人换个 IP 照常登录", async () => {
  const a = new Accounts(memSql(), {} as never, async () => {});
  for (let i = 0; i < PER_PAIR; i++) a.recordFail(NAME, STRANGER, NOW);
  assert.equal(await blocked(a, NAME, STRANGER), true);
  assert.equal(await blocked(a, NAME, OWNER_IP), false);
  await a.loggedIn(NAME, OWNER_IP, NOW);
  assert.equal(await blocked(a, NAME, STRANGER), true);
});

test("很多 IP 一起撞同一个用户名, 到全局阈值才锁; 一个 IP 换名字喷洒也会被限", async () => {
  const a = new Accounts(memSql(), {} as never, async () => {});
  flood(a, 0, NAME_WIDE / 2);
  assert.equal(await blocked(a, NAME, OWNER_IP), false);
  flood(a, NAME_WIDE / 2, NAME_WIDE);
  assert.equal(await blocked(a, NAME, OWNER_IP), true);
  const b = new Accounts(memSql(), {} as never, async () => {});
  for (let i = 0; i < 30; i++) b.recordFail(`user${i}`, STRANGER, NOW);
  assert.equal(await blocked(b, "someone", STRANGER), true);
  assert.equal(await blocked(b, "someone", OWNER_IP), false);
});

test("分布式撞库到全局阈值: 30 天内登录成功过的 IP 照常放行, 仍受 用户名 + IP 阈值限制 (#330)", async () => {
  const sql = memSql();
  const a = new Accounts(sql, {} as never, async () => {});
  await a.loggedIn(NAME, OWNER_IP, NOW - 20 * DAY);
  flood(a);
  assert.equal(await blocked(a, NAME, STRANGER), true);
  assert.equal(await blocked(a, NAME, OWNER_IP), false);
  // 信任存在库里, DO 重建后仍在 (失败计数在内存, 重建后清零, 这里重灌)
  const b = new Accounts(sql, {} as never, async () => {});
  flood(b);
  assert.equal(await blocked(b, NAME, OWNER_IP), false);
  for (let i = 0; i < PER_PAIR; i++) b.recordFail(NAME, OWNER_IP, NOW);
  assert.equal(await blocked(b, NAME, OWNER_IP), true);
});

test("信任 IP 过 30 天失效, 每天的清理删掉; 库里只存 hash 不存明文 IP (#330)", async () => {
  const sql = memSql();
  const a = new Accounts(sql, {} as never, async () => {});
  await a.loggedIn(NAME, OWNER_IP, NOW - 31 * DAY);
  flood(a);
  assert.equal(await blocked(a, NAME, OWNER_IP), true);
  assert.equal(a.pruneTrusted(NOW), 1);
  await a.loggedIn(NAME, OWNER_IP, NOW);
  const dump = JSON.stringify(sql.exec("SELECT * FROM acct_login_ip").toArray());
  assert.equal(dump.includes(OWNER_IP), false);
  assert.equal(a.pruneTrusted(NOW), 0);
});
