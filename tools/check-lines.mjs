#!/usr/bin/env node
// 文件行数门禁 (#1144 H): 代码文件不超过 500 行 (规范 4.1)。已经超的记在 tools/lines-ratchet.json, 只许变短不许变长;
// 新文件或没记的文件超 500 行直接失败。口径与巡检尺子 (tools/arch-patrol) 的 size.over500 一致: git ls-files 的代码文件, 排除生成物, 按换行数。
// 451-500 行的文件个数 (size.near500) 记在棘轮的 near, 只减不增 (#1911)。
// 用法: node tools/check-lines.mjs [--write [--init]] [--self-test]
import { readFileSync, writeFileSync } from "node:fs";
import { CODE_EXT, GENERATED, LIMIT } from "./arch-patrol/plugins.mjs";
import { Repo } from "./arch-patrol/repo.mjs";

const RATCHET = "tools/lines-ratchet.json";
const NEAR = 451;
const lines = (text) => (text.match(/\n/g) ?? []).length;

/** 对照棘轮: 返回 { fail: [...], loose: [...], next: 收紧后的棘轮, near: 451-500 行的个数 }; nearCap 没记时不查。 */
export function check(sizes, ratchet, nearCap) {
  const fail = [];
  const loose = [];
  const next = {};
  const near = Object.values(sizes).filter((n) => n >= NEAR && n <= LIMIT).length;
  if (nearCap !== undefined && near > nearCap) fail.push(`${NEAR}-${LIMIT} 行的文件 ${near} 个, 比棘轮记的 ${nearCap} 个多: 只减不增, 拆到 ${NEAR - 1} 行以内`);
  else if (nearCap !== undefined && near < nearCap) loose.push(`${NEAR}-${LIMIT} 行的文件 ${nearCap} → ${near} 个`);
  for (const [f, n] of Object.entries(sizes)) {
    if (n <= LIMIT) {
      if (f in ratchet) loose.push(`${f} 已降到 ${n} 行, 可从棘轮里删掉`);
      continue;
    }
    const cap = ratchet[f];
    if (cap === undefined) fail.push(`${f} ${n} 行, 超过 ${LIMIT} 行: 拆文件, 不能加进棘轮`);
    else if (n > cap) fail.push(`${f} ${n} 行, 比棘轮记的 ${cap} 行还长: 只许变短`);
    else if (n < cap) loose.push(`${f} ${cap} → ${n} 行`);
    next[f] = n;
  }
  for (const f of Object.keys(ratchet)) if (!(f in sizes)) loose.push(`${f} 已删除`);
  return { fail, loose, next, near };
}

function selfTest() {
  const r = check({ "a.ts": 520, "b.ts": 600, "c.ts": 499, "d.ts": 700 }, { "a.ts": 530, "b.ts": 590, "c.ts": 510, "e.ts": 900 });
  const sizes = { "x.ts": 451, "y.ts": 500, "z.ts": 450 };
  const up = check(sizes, {}, 1);
  const down = check(sizes, {}, 3);
  const ok = r.fail.length === 2 && r.fail[0].startsWith("b.ts") && r.fail[1].startsWith("d.ts") && r.loose.length === 3 && r.next["a.ts"] === 520 && r.near === 1
    && up.near === 2 && up.fail.length === 1 && down.fail.length === 0 && down.loose.length === 1 && check(sizes, {}, 2).loose.length === 0 && nearCapOf(5, 2, false) === 2 && nearCapOf(1, 2, false) === 1 && nearCapOf(1, 2, true) === 2 && nearCapOf(undefined, 2, false) === 2;
  console.log(ok ? "check-lines 自测通过" : `check-lines 自测失败: ${JSON.stringify(r)}`);
  process.exit(ok ? 0 : 1);
}

/** --write 写的 near: 只往下收, 没记过时记现在的; --init 直接记现在的。 */
export const nearCapOf = (cap, near, init) => (init || cap === undefined ? near : Math.min(cap, near));

if (process.argv.includes("--self-test")) selfTest();
// 文件清单与巡检尺子同一个来源 (git ls-files, 没有 git 时遍历目录)
const repo = new Repo(process.cwd());
const files = repo.all.filter((f) => CODE_EXT.test(f) && !GENERATED.test(f));
const sizes = Object.fromEntries(files.map((f) => [f, lines(repo.read(f))]));
const saved = JSON.parse(readFileSync(RATCHET, "utf8"));
const { fail, loose, next, near } = check(sizes, saved.files, saved.near);
if (process.argv.includes("--write")) {
  // --init 只在第一次建棘轮时用: 把现在超的全部记下; 平时 --write 只收紧, 不会把新超的加进去
  const init = process.argv.includes("--init");
  const base = init ? Object.fromEntries(Object.entries(sizes).filter(([, n]) => n > LIMIT)) : next;
  const sorted = Object.fromEntries(Object.entries(base).sort());
  const cap = nearCapOf(saved.near, near, init);
  writeFileSync(RATCHET, `${JSON.stringify({ note: `超 ${LIMIT} 行的存量文件只许变短, near 是 ${NEAR}-${LIMIT} 行的文件个数只减不增 (tools/check-lines.mjs)`, near: cap, files: sorted }, null, 2)}\n`);
  console.log(`已写 ${RATCHET}: ${Object.keys(sorted).length} 个文件, near ${cap}`);
  process.exit(0);
}
for (const l of loose) console.log(`可收紧: ${l} (node tools/check-lines.mjs --write)`);
for (const l of fail) console.log(`失败: ${l}`);
console.log(fail.length ? `check-lines 失败 ${fail.length} 处` : `check-lines 通过: 超 ${LIMIT} 行的 ${Object.keys(next).length} 个, 都没变长; ${NEAR}-${LIMIT} 行的 ${near} 个${saved.near === undefined ? " (棘轮没记 near, 不查)" : `, 上限 ${saved.near}`}`);
process.exit(fail.length ? 1 : 0);
