import assert from "node:assert/strict";
import { after, test } from "node:test";
import { WakeLab, type MailProbe } from "./wake-harness";

// #1454 在真 workerd 上量收 HTML 信时 R2 总量那条 SUM: 改前每封信读整张 file 表 (N 行), 改后每次唤醒只第一封读一次, 热实例 0 行
const TS = 1_800_000_000_000;
const FILES = 300;
const SUM = /SUM\(size\) AS b FROM file WHERE store = 'r2'/;
const TAIL = /FROM ev ORDER BY seq DESC LIMIT/;
// 不算 SUM 与 ev 尾巴 (线上走边缘快照): 冷 24, 热 12 (同 #1449)
const COLD_MAX = 24;
const WARM_MAX = 12;
const lab = new WakeLab();
lab.bind = true;
after(() => lab.close());

const html = (i: number) => ({ from: "noreply@github.com", to: "me@x.io", subject: `s${i}`, html: `<div>hello ${i} ${"x".repeat(600)}</div>`, messageId: `<m${i}@x>`, ts: TS + i });
const read = (p: MailProbe, re?: RegExp) => p.hub.filter((r) => !re || re.test(r.stmt)).reduce((n, r) => n + r.r, 0);
const rest = (p: MailProbe) => read(p) - read(p, SUM) - read(p, TAIL);
const lines = (p: MailProbe) => [...p.hub].sort((a, b) => b.r - a.r).filter((r) => r.r).map((r) => `${r.r} x${r.n} ${r.stmt.slice(0, 90)}`).join("\n");

test(`file 表 ${FILES} 行: 每次唤醒只第一封 HTML 信 SUM 一次, 之后的信 0 行, 每封信其余读行有上限`, async () => {
  // 第一封建邮件群与 D1 表, 再播 file 行
  await lab.mails([html(0)]);
  await lab.raw(Array.from({ length: FILES }, (_, i) => `INSERT INTO file (id, grp, name, size, mime, by, created, done, refs, store) VALUES ('f_s${i}', 'g', 'n', 10, 'x', 'o', 1, 1, 1, 'r2')`));
  for (const n of [1, 2]) {
    const probes = await lab.mails([html(n * 10), html(n * 10 + 1), html(n * 10 + 2)]);
    const [cold, ...warm] = probes;
    console.log(`第 ${n} 次唤醒: 冷那封 SUM 读 ${read(cold!, SUM)} 行, 其余 ${rest(cold!)} 行; 热的 SUM ${warm.map((p) => read(p, SUM)).join(", ")} 行, 其余 ${warm.map(rest).join(", ")} 行`);
    assert.equal(cold!.hub.filter((r) => SUM.test(r.stmt)).reduce((k, r) => k + r.n, 0), 1, lines(cold!));
    assert.ok(read(cold!, SUM) >= FILES, lines(cold!));
    assert.ok(rest(cold!) <= COLD_MAX, lines(cold!));
    for (const p of warm) {
      assert.equal(read(p, SUM), 0, lines(p));
      assert.ok(rest(p) <= WARM_MAX, lines(p));
    }
  }
});
