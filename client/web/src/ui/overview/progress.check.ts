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
ok(p.count.run === 13, `真在干 13 (实得 ${p.count.run})`);
ok(p.count.hold === 4, `暂停 4 (实得 ${p.count.hold})`);
ok(p.count.verify === 2, `待实测 2 (实得 ${p.count.verify})`);
ok(p.count.idle === 6, `空闲 6 (实得 ${p.count.idle})`);
ok(p.waitMe >= 6, `卡在你至少 6 件 (实得 ${p.waitMe})`);
const cf = p.rows.find((r) => r.topic.id === 23241);
ok(cf?.effect === "measured" && cf.stage.join("") === "111111", "CF DO 压降: 六格到实测且有数字");
const node = p.rows.find((r) => r.topic.id === 29479);
ok(!!node?.stage.includes(2), "node 维护: 卡住的那格标红");
ok(p.rows.findIndex((r) => r.lane === "hold") > p.rows.findIndex((r) => r.lane === "run"), "真在干排在暂停前");
const none = globalProgress({ topics: sampleTopics(now).map((t) => ({ ...t, status: "done" as const })), board: [] });
ok(none.open === 0, "已结的不进全局进展");
