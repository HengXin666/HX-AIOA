// 每轮快照自测: node --import tsx client/web/src/agentgui/ckpt.check.ts (不进应用包)
import { CKPT_NOTE, noteText, seqOfMessage, statLine, statusZh } from "./ckpt";
import { Reducer } from "./reduce";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}

eq(seqOfMessage("t12-u"), 12, "用户消息 id 取 seq");
eq(seqOfMessage("t12.5-u"), null, "本机未回包的消息没有快照");
eq(seqOfMessage("t12"), null, "助手消息不算");
eq(statusZh("A"), "恢复", "A 是恢复");
eq(statusZh("D"), "删除", "D 是删除");
eq(statusZh("T"), "改回", "其他算改回");
eq(statLine([]), "工作区和那时一样, 没有要改的文件", "没有改动");
eq(statLine([{ path: "a", status: "M", add: 2, del: 1 }, { path: "b", status: "D", add: 0, del: 5 }]), "2 个文件 +2 -6", "改动统计");
eq(noteText({ goal: "修 bug", files: 3 }), '已回到 "修 bug" 这一轮之前, 还原了 3 个文件', "时间线一行");
eq(noteText({ files: 0 }), "已回到这一轮之前, 工作区没有改动", "没有改动的一行");

const r = new Reducer([
  { seq: 1, at: 1, m: { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { prompt: [{ type: "text", text: "修 bug" }] } } },
  { seq: 2, at: 2, m: { jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } } },
  { seq: 3, at: 3, m: { jsonrpc: "2.0", method: CKPT_NOTE, params: { seq: 1, goal: "修 bug", files: 2 } } },
]);
const last = r.view.turns.at(-1);
eq(last?.items.at(-1), { t: "note", key: "k3", text: '已回到 "修 bug" 这一轮之前, 还原了 2 个文件' }, "回退记录进时间线");
eq(new Reducer([{ seq: 1, at: 1, m: { jsonrpc: "2.0", method: CKPT_NOTE, params: {} } }]).view.turns.length, 0, "没有轮时不凭空开一轮");

console.log(`ckpt: ${n} 项通过`);
