import {
  BINDING_STAGES,
  BINDINGS_PAGE_DEFAULT,
  BINDINGS_PAGE_MAX,
  BINDINGS_Q,
  LEDGER_FAKE,
  ledgerCursor,
  ledgerItems,
  ledgerKey,
  ledgerNewer,
  parseLedgerCursor,
  previewOfEnvelope,
  type Binding,
  type BindingLedger,
  type Envelope,
  type LedgerRow,
} from "@hx-aioa/protocol";
import { canRead, ownAccount } from "../api-chats";
import type { ReqCtx } from "../core";
import { clampInt, json } from "../http";
import { itemsOpen, ledgerJudge } from "./points";

// 落实总账 (#2259, docs/api/topics.md): 看的人读得到的所有群的原话绑定, 新动静在前; 计数看全部, 只给这一页补原话正文
const SAID_MAX = 200;

function said(ev: Envelope | undefined): LedgerRow["said"] {
  if (!ev || ev.deleted) return undefined;
  return { text: previewOfEnvelope(ev).slice(0, SAID_MAX), ...(ev.by ? { by: ev.by } : {}), name: ev.source.name, ts: ev.ts };
}

/** GET /api/v1/bindings[?stage=<阶段|fake>&before=<游标>&limit=N]: 读不到的群整群不出现, 计数也不算。 */
export async function listBindings(c: ReqCtx): Promise<Response> {
  const core = c.core;
  const seen = new Map<string, boolean>();
  const sees = (room: string) => seen.get(room) ?? (seen.set(room, canRead(core, c.who, room)), seen.get(room)!);
  const all = core.chats.bindings.all().filter((b) => sees(b.room)).sort(ledgerNewer);
  const viewer = ownAccount(c) ?? "";
  const open = viewer ? await itemsOpen(core, { uid: viewer, issues: [...new Set(all.flatMap((b) => b.issues))], prs: [...new Set(all.flatMap((b) => b.prs))] }) : { known: false, issues: [], prs: [] };
  const judged = await ledgerJudge(core, { viewer, bindings: all, open });
  const fake = new Set(judged.fake);
  const sp = c.url.searchParams;
  const stage = sp.get(BINDINGS_Q.stage);
  const cur = parseLedgerCursor(sp.get(BINDINGS_Q.before));
  const limit = clampInt(sp.get(BINDINGS_Q.limit), BINDINGS_PAGE_DEFAULT, BINDINGS_PAGE_MAX) || BINDINGS_PAGE_DEFAULT;
  const pick = (b: Binding) => (stage === LEDGER_FAKE ? fake.has(ledgerKey(b)) : !stage || !(BINDING_STAGES as readonly string[]).includes(stage) || b.stage === stage);
  const after = (b: Binding) => !cur || b.updatedAt < cur.at || (b.updatedAt === cur.at && b.seq < cur.seq);
  const hits = all.filter((b) => pick(b) && after(b));
  const page = hits.slice(0, limit);
  const evs = new Map((await core.store.bySeqs(page.map((b) => b.seq))).map((e) => [e.seq, e]));
  const rows: LedgerRow[] = page.map((b) => {
    const roomTitle = core.chats.chat(b.room)?.title;
    const topicTitle = b.topic ? core.chats.topics.get(b.topic)?.title : undefined;
    const s = said(evs.get(b.seq));
    return { ...b, ...(roomTitle ? { roomTitle } : {}), ...(topicTitle ? { topicTitle } : {}), ...(s ? { said: s } : {}), ...ledgerItems(b, open), fakeDone: fake.has(ledgerKey(b)) };
  });
  const next = hits.length > limit ? ledgerCursor(page[page.length - 1]!) : undefined;
  return json({ rows, summary: judged.summary, known: open.known, ...(next ? { next } : {}) } satisfies BindingLedger);
}
