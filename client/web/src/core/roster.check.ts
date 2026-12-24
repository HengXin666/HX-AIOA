// @ 名单本地缓存 (#1295) 的增量与校验自测: node --import tsx client/web/src/core/roster.check.ts (不进应用包)
import type { RoomMember } from "@hx-aioa/protocol";
import { applyRoster, rosterDrifted, rosterFrom, rosterList } from "./roster-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const m = (id: string, joined: number, role: RoomMember["role"] = "member"): RoomMember => ({ id, name: id, display: id, role, joined });

const base = rosterFrom([m("u_b", 20), m("owner", 0, "owner"), m("u_a", 10)]);
ok(rosterList(base).map((x) => x.id).join() === "owner,u_a,u_b", "按进群时间排, 群主在最前");
const added = applyRoster(base, { put: [m("u_c", 30)] });
ok(added.size === 4 && base.size === 3, "put 新人加进名单, 不改原来的");
const promoted = applyRoster(added, { put: [m("u_a", 10, "admin")] });
ok(promoted.get("u_a")?.role === "admin" && promoted.size === 4, "put 已有的人就地改");
const removed = applyRoster(promoted, { del: ["u_b"] });
ok(!removed.has("u_b") && removed.size === 3, "del 移出");
ok(!rosterDrifted(removed, 3) && rosterDrifted(removed, 4) && !rosterDrifted(removed, undefined), "人数对不上才算漏了增量");
console.log(`roster.check: ${n} 项通过`);
