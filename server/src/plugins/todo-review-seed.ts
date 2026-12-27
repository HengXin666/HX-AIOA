import { REVIEW_STATES, reviewMissing, type ReviewArt, type ReviewLevel, type ReviewState, type TodoReview } from "@hx-aioa/protocol";
import { PLUGIN_FLAG_DDL } from "./allow-store";
import { stable } from "../schema-ver";
import seed from "./todo-review-seed.json";
import type { TodoStore } from "./todos";

// 存量评审件 (#2025, 决策包 #1818): 主人点头机制前已交图等点头的四件, 按真实状态种进队列一次;
// 只种进有那个群 (同 id 同名) 的部署, 别的部署没有这个群就什么都不写; 标记之后每次唤醒只多一次按主键的读 (同 todo-migrate)
const FLAG = "review-seed-v1";
type SeedItem = { id: string; title: string; repo: string; issue: number; at: string; lv: number; st: string; owner?: string; quote: string; art: ReviewArt[]; link: string; opts: string[]; flag?: string };

/** 一件存量的 review: 登记 (第 0 版), 有图的再记一步提交 (第 1 版); 门禁不齐的停在待出图。 */
export function seedReview(s: SeedItem, by: string, room: string): TodoReview {
  const at = Date.parse(s.at);
  const base: TodoReview = { st: "draft", lv: s.lv as ReviewLevel, ...(s.owner ? { owner: s.owner } : {}), ver: 0, art: s.art, opts: s.opts, link: s.link, from: [{ room, seq: 0, text: s.quote, at }], log: [{ at, by, call: "register", to: "draft", ver: 0 }], ...(s.flag ? { flag: s.flag } : {}) };
  const want = (REVIEW_STATES as readonly string[]).includes(s.st) ? (s.st as ReviewState) : "draft";
  if (want !== "pending" || reviewMissing(base).length) return base;
  return { ...base, st: "pending", ver: 1, log: [...base.log, { at, by: s.owner ?? by, call: "submit", to: "pending", ver: 1 }] };
}

/** 种一次; title 是部署里那个群现在的名字 (不是那个群返回 0 并打标记)。返回种下的件数。 */
export function seedReviews(sql: SqlStorage, todos: TodoStore, title: (room: string) => string | undefined, owner: string, now = Date.now()): number {
  sql.exec(PLUGIN_FLAG_DDL);
  if (stable(sql, "plugin_flag", "SELECT v FROM plugin_flag WHERE k = ?", FLAG).length) return 0;
  let n = 0;
  if (title(seed.room) === seed.roomTitle) {
    const items = todos.list(seed.room, owner);
    for (const s of seed.items as SeedItem[]) {
      // 群里已有这个 issue 的待办 (一件事只留一条): 评审挂到那一条上; 已有评审的不覆盖
      const twin = items.find((t) => t.repo === s.repo && t.issue === s.issue);
      if (twin?.review || todos.get(seed.room, s.id, owner)) continue;
      const id = twin?.id ?? s.id;
      if (!twin && typeof todos.upsert(seed.room, [{ id, title: s.title, repo: s.repo, issue: s.issue }], now, owner) === "string") continue;
      if (typeof todos.setReview(seed.room, id, seedReview(s, seed.by, seed.room), { ...(s.owner ? { who: s.owner } : {}), link: s.link }, owner, now) !== "string") n += 1;
    }
  }
  sql.exec("INSERT INTO plugin_flag (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", FLAG, String(n));
  return n;
}
