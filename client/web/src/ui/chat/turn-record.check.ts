// 执行记录只看这一回合与记录里的图 (#712, 切点 ui.chat.turn.record): node --import tsx client/web/src/ui/chat/turn-record.check.ts (不进应用包)
import { TURN_RECORD_NONE, type MsgCardPart, type TurnRecord } from "@hx-aioa/protocol";
import { RECORD_OUT_OF_RANGE, recordImages, turnRecordView } from "./turn-record";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const PROXY = "/api/v1/cloud-agent/gateways/gw/media?accountId=acc&ref=harkatt%3A%2F%2Fa";
const rec: TurnRecord = {
  agent: "Hark",
  owner: "HX",
  items: [
    { id: "p0", role: "user", text: "接入人私下说的", at: 1 },
    { id: "a0", role: "assistant", text: "好", at: 2, media: [{ kind: "image", name: "old.png", url: "/x" }] },
    { id: "m1", role: "user", text: "转发", at: 3, mine: true },
    { id: "a1", role: "assistant", text: "", at: 4, mine: true, media: [{ kind: "image", name: "dsm.jpg", url: PROXY }, { kind: "image", name: "fnos.jpg", url: "https://cdn.example/f.jpg" }, { kind: "file", name: "报告.pdf", url: "/r" }] },
    { id: "a2", role: "assistant", text: "对比图", at: 5, mine: true, media: [{ kind: "image", name: "", url: "/c.png", mime: "image/png" }] },
    { id: "u2", role: "user", text: "下一回合", at: 6 },
  ],
};
const parts: MsgCardPart[] = [
  { type: "markdown", text: "收到" },
  { type: "media", media: [{ kind: "image", name: "dsm.jpg", file: { id: "p1", name: "dsm.jpg", size: 1, mime: "image/jpeg" } }, { kind: "image", name: "fnos.jpg", wait: true }] },
];

// 只看这一回合: 别的回合 (接入人私下说的, 下一回合) 不显示, 记下条数
const v = turnRecordView(rec, parts);
ok(v.rows.map((r) => r.id).join() === "m1,a1,a2", "只留标了 mine 的条目, 顺序不变");
ok(v.others === 3 && !v.empty, "别的回合 3 条");

// 附件: 卡上存成群文件的认名字用群文件, 认不出的用网关地址; 图与文件分开
const a1 = v.rows[1]!.media;
ok(a1[0]!.image && a1[0]!.file?.id === "p1" && !a1[0]!.url, "卡上已存成群文件的图用群文件 (群成员都能看)");
ok(a1[1]!.image && a1[1]!.url === "https://cdn.example/f.jpg" && !a1[1]!.file, "卡上还在取的: 用网关地址");
ok(!a1[2]!.image && a1[2]!.name === "报告.pdf", "文件不当图");
ok(v.rows[2]!.media[0]!.image && v.rows[2]!.media[0]!.name === "图片", "按类型认图, 没名字写 图片");
ok(new Set(v.rows.flatMap((r) => r.media.map((m) => m.key))).size === 4, "附件 key 不重");

// 看大图: 整回合的图一列, 每条从第几张起
const { images, from } = recordImages(v.rows);
ok(images.length === 3 && from.a1 === 0 && from.a2 === 2, "整回合 3 张图, 对比图是第 3 张");

// 没有这一回合的条目: 对话里有别的 (超出最近 N 条) 与根本没有记录说法不同
ok(turnRecordView({ ...rec, items: rec.items.filter((i) => !i.mine) }, parts).empty === RECORD_OUT_OF_RANGE, "不在最近 N 条里");
ok(turnRecordView({ agent: "Hark", owner: "", items: [] }, parts).empty === TURN_RECORD_NONE, "没有经网关的对话");
ok(turnRecordView({ agent: "Hark", owner: "", items: [], note: "自定说明" }, parts).empty === "自定说明", "服务端给的说明优先");

console.log(`turn-record 自测通过 (${n} 条)`);
