import type { Envelope } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { CTX_SEARCH_PAGE_MAX, CTX_SEARCH_PAGE_MIN } from "./constants";

// 议题范围的搜索 (#1957): 原来先把议题最新 budget 行 (默认 2000) 整读出来再从新往旧挑, 凑够 limit 条命中也读满; 改成按页从新往旧读 (页 10 翻倍到 200), 命中够了就不再读。
// 每个议题两路: 议题自己的行 (ev_topic) 与收进来的群流行 (collected), 各自最多 budget 行原始窗口, 同 topicsBefore(ids, MAX, budget) 的窗口;
// 归并从新往旧, 跳过撤回, 同号去重, 出够 budget 条就停: 出的序列与 topicsBefore(...).reverse() 逐条相同。
// 一页: 读到的行, 这页原始窗口的下界 (下一页 before), 原始窗口条数 (收进来的行可能已不在库里, 按号数)
type Page = { rows: Envelope[]; lo: number; raw: number };
type Lane = { buf: Envelope[]; before: number; page: number; left: number; done: boolean; read: (before: number, n: number) => Promise<Page> };

export async function* topicNewest(core: Core, ids: readonly number[], budget: number): AsyncGenerator<Envelope> {
  const lanes: Lane[] = [];
  for (const id of ids) {
    const t = core.chats.topics.get(id);
    if (!t) continue;
    const col = t.collected;
    lanes.push(
      lane(budget, async (before, n) => {
        const rows = (await core.store.topicBefore(t.id, before, n)).slice(-n);
        return { rows, lo: rows[0]?.seq ?? 0, raw: rows.length };
      }),
    );
    lanes.push(
      lane(budget, async (before, n) => {
        const seqs = col.filter((s) => s < before).slice(-n);
        return { rows: await core.store.bySeqs(seqs), lo: seqs[0] ?? 0, raw: seqs.length };
      }),
    );
  }
  const seen = new Set<number>();
  let out = 0;
  while (out < budget) {
    for (const l of lanes) if (!l.buf.length && !l.done) await fill(l);
    let top: Lane | undefined;
    for (const l of lanes) if (l.buf.length && (!top || l.buf.at(-1)!.seq > top.buf.at(-1)!.seq)) top = l;
    if (!top) return;
    const ev = top.buf.pop()!;
    if (ev.deleted || seen.has(ev.seq)) continue;
    seen.add(ev.seq), out++;
    yield ev;
  }
}

const lane = (cap: number, read: Lane["read"]): Lane => ({ buf: [], before: Number.MAX_SAFE_INTEGER, page: CTX_SEARCH_PAGE_MIN, left: cap, done: cap <= 0, read });

async function fill(l: Lane): Promise<void> {
  const want = Math.min(l.page, l.left);
  const got = await l.read(l.before, want);
  l.buf = got.rows.sort((a, b) => a.seq - b.seq);
  l.left -= got.raw;
  l.before = got.lo;
  l.page = Math.min(l.page * 2, CTX_SEARCH_PAGE_MAX);
  l.done = got.raw < want || l.left <= 0;
}
