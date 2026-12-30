// 全局进展分道自测 (#2216): node --import tsx client/web/src/ui/overview/progress.check.ts (不进应用包)
import { globalProgress } from "@hx-aioa/protocol";
import { sampleBoard, sampleTopics } from "./progress-sample";

const ok = (c: boolean, m: string) => {
  if (!c) throw new Error(`没过: ${m}`);
  console.log(`过: ${m}`);
};
const now = 1_766_880_000_000;
const p = globalProgress({ topics: sampleTopics(now), board: sampleBoard(now) });
ok(p.open === 25, `进行中 25 件 (实得 ${p.open})`);
// #2423 起分道只读 state: 等主人的 7 件与等外部的 1 件 (含 3 件有人在跑) 进暂停, 待验收 2 件进待实测
ok(p.count.run === 10, `真在干 10 (实得 ${p.count.run})`);
ok(p.count.hold === 8, `暂停 8 (实得 ${p.count.hold})`);
ok(p.count.verify === 2, `待实测 2 (实得 ${p.count.verify})`);
ok(p.count.idle === 5, `空闲 5 (实得 ${p.count.idle})`);
ok(p.waitMe === 7, `卡在你 7 件 (实得 ${p.waitMe})`);
const cf = p.rows.find((r) => r.topic.id === 23241);
ok(cf?.effect === "measured" && cf.stage.join("") === "111111", "CF DO 压降: 六格到实测且有数字");
const node = p.rows.find((r) => r.topic.id === 29479);
ok(!!node?.stage.includes(2), "node 维护: 卡住的那格标红");
ok(p.rows.findIndex((r) => r.lane === "hold") > p.rows.findIndex((r) => r.lane === "run"), "真在干排在暂停前");
const t0 = sampleTopics(now)[0]!;
const text = globalProgress({ topics: [{ ...t0, state: "doing", delivery: [], card: { ...t0.card, now: "【待评审】已合入, 已部署, 实测通过 3 → 1" } }], board: [] }).rows[0]!;
ok(!text.waitMe && text.lane === "idle" && text.effect === "none" && text.stage.slice(3).join("") === "000", "\"现在\" 写什么都不认, 只看 state 与 delivery");
const none = globalProgress({ topics: sampleTopics(now).map((t) => ({ ...t, status: "done" as const })), board: [] });
ok(none.open === 0, "已结的不进全局进展");
