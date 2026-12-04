import assert from "node:assert/strict";
import { test } from "node:test";
import { Accounts } from "../src/accounts/service";
import { memSql } from "./sql";

// #321 L1: 登录失败限流按 用户名 + IP 计, 陌生人锁不住主人; 同一用户名全局阈值高得多, IP 换名字喷洒也会被限
const NAME = "owner";
const OWNER_IP = "203.0.113.1";
const STRANGER = "198.51.100.7";
const PER_PAIR = 10;
const NOW = 1_763_712_000_000;
const blocked = (a: Accounts, name: string, ip: string) => {
  try {
    a.checkThrottle(name, ip, NOW);
    return false;
  } catch {
    return true;
  }
};

test("陌生 IP 输错只锁它自己, 主人换个 IP 照常登录", () => {
  const a = new Accounts(memSql(), {} as never, async () => {});
  for (let i = 0; i < PER_PAIR; i++) a.recordFail(NAME, STRANGER, NOW);
  assert.equal(blocked(a, NAME, STRANGER), true);
  assert.equal(blocked(a, NAME, OWNER_IP), false);
  a.clearFails(NAME, OWNER_IP);
  assert.equal(blocked(a, NAME, STRANGER), true);
});

test("很多 IP 一起撞同一个用户名, 到全局阈值才锁; 一个 IP 换名字喷洒也会被限", () => {
  const a = new Accounts(memSql(), {} as never, async () => {});
  for (let i = 0; i < 50; i++) a.recordFail(NAME, `10.0.0.${i}`, NOW);
  assert.equal(blocked(a, NAME, OWNER_IP), false);
  for (let i = 50; i < 100; i++) a.recordFail(NAME, `10.0.0.${i}`, NOW);
  assert.equal(blocked(a, NAME, OWNER_IP), true);
  const b = new Accounts(memSql(), {} as never, async () => {});
  for (let i = 0; i < 30; i++) b.recordFail(`user${i}`, STRANGER, NOW);
  assert.equal(blocked(b, "someone", STRANGER), true);
  assert.equal(blocked(b, "someone", OWNER_IP), false);
});
