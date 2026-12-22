// Agent 能力文档页的筛选自测 (#1042): node --import tsx client/web/src/ui/docs/ops-model.check.ts (不进应用包)
import { OPS, opAgentReady } from "@hx-aioa/protocol";
import { filtered, groupLines, NO_FILTER, opFacts, pickGroup } from "./ops-model";

const ok = (c: boolean, m: string) => {
  if (!c) throw new Error(m);
};
ok(filtered(NO_FILTER).length === OPS.length, "不筛时全部都在");
ok(filtered({ ...NO_FILTER, wait: "push" }).every((o) => o.cost.wait === "push"), "推送筛选只留推送");
ok(filtered({ ...NO_FILTER, avail: "gap" }).every((o) => !opAgentReady(o)), "暂不可用筛选只留没有命令的");
ok(filtered({ ...NO_FILTER, q: "ctx watch" }).some((o) => o.id === "listen.stream"), "按命令搜得到");
const lines = groupLines({ ...NO_FILTER, avail: "gap" });
ok(lines.find((l) => l.id === "local")!.n === 0, "命令行本身全都 Agent 可用");
ok(pickGroup("local", lines) === "local", "地址里的组照用");
ok(pickGroup("nope", lines) === lines.find((l) => l.n > 0)!.id, "不认识的组取第一个有命中的");
ok(opFacts(OPS.find((o) => o.id === "listen.await")!).some((f) => f.value === "0.9.16 #1046"), "since 与 issue 合成一格");
console.log("ops-model 自测通过");
