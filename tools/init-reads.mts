// 量 Hub 唤醒的 init 读写行 (#1401): pnpm exec tsx tools/init-reads.mts [每表行数] [ev 条数] [邮件条数]
// 依次: 新库首唤醒, 第二次唤醒, 播种后稳态, 旧库升级 (删掉 ev_kind_rare 与 facet 版本) 及其下一次; 数字来自真 workerd 的 rowsRead
import { WakeLab, readers, type Wake } from "../server/test/wake-harness.ts";

const [k = 40, ev = 11_000, mail = 1_300] = process.argv.slice(2).map(Number);
const lab = new WakeLab();
const show = (name: string, w: Wake, verbose = true) => {
  console.log(`${name}: 读 ${w.read} 行, 写 ${w.written} 行`);
  if (verbose) for (const l of readers(w)) console.log(`  ${l}`);
};
try {
  show("新库首唤醒", await lab.wake(), false);
  show("第二次唤醒", await lab.wake());
  console.log("播种", JSON.stringify(await lab.seed(k, ev, mail)));
  await lab.wake();
  show(`稳态 (每表 ${k} 行, ev ${ev} 条)`, await lab.wake());
  show("再一次", await lab.wake());
  // 旧版本留下的库: 上一版没有这个索引也没有 facet 版本; 换部署后第一次唤醒
  await lab.raw(["DROP INDEX ev_kind_rare", "DELETE FROM mail_conf WHERE k = 'facet_v'"]);
  lab.deploy("v2");
  show("旧库升级 (缺 ev_kind_rare 与 facet 版本)", await lab.wake(), false);
  show("升级后下一次", await lab.wake());
  show("子号 Hub 首唤醒", await lab.wake("sub-u1"), false);
  show("子号 Hub 第三次", (await lab.wake("sub-u1"), await lab.wake("sub-u1")));
} finally {
  lab.close();
}
