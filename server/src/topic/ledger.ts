import {
  BINDING_STAGES,
  BINDINGS_PAGE_DEFAULT,
  LEDGER_ARCHIVED,
  LEDGER_REJECTED,
  ledgerRoomTitle,
  LEDGER_WAITING,
  isLedgerRoom,
  ledgerFlag,
  ledgerRoomOf,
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
  CTX_LEDGER_Q,
  isTopicId,
  type BindingLedger,
  type CtxLedger,
  type Envelope,
  type LedgerRow,
} from "@hx-aioa/protocol";
import { canRead, ownAccount } from "../api-chats";
import type { Core, ReqCtx } from "../core";
import { CODE_FORBIDDEN } from "../constants";
import { ApiFail, clampInt, json } from "../http";
import { errCtxPermMissing } from "../ctx/constants";
import { bad, gone, guardedReader, noteRead, roomDenied } from "../ctx/read";
import type { CtxReq } from "../ctx/route";
import { topicReach } from "../ctx/topic-scope";
import { sentNotices } from "./binding-notify";
import { itemsOpen, ledgerJudge } from "./points";

// 落实总账 (#2259, docs/api/topics.md): 看的人读得到的所有群的原话绑定, 新动静在前; 计数看全部, 只给这一页补原话正文
const SAID_MAX = 200;

function said(ev: Envelope | undefined): LedgerRow["said"] {
  if (!ev || ev.deleted) return undefined;
  return { text: previewOfEnvelope(ev).slice(0, SAID_MAX), ...(ev.by ? { by: ev.by } : {}), name: ev.source.name, ts: ev.ts };
}

type Page = { rows: LedgerRow[]; evs: Map<number, Envelope>; ledger: BindingLedger };

/** 一页总账: all 是看的人读得到的绑定 (已按新动静排好); 计数看没归档的全部另数归档的, 只给这一页补原话正文与 issue / PR 状态; ?stage=archived 只列归档的。 */
async function ledgerPage(core: Core, viewer: string, all: Binding[], sp: URLSearchParams): Promise<Page> {
  const open = viewer ? await itemsOpen(core, { uid: viewer, issues: [...new Set(all.flatMap((b) => b.issues))], prs: [...new Set(all.flatMap((b) => b.prs))] }) : { known: false, issues: [], prs: [] };
  const live = all.filter((b) => !b.archived);
  const judged = await ledgerJudge(core, { viewer, bindings: live, open });
  const fake = new Set(judged.fake);
  const stage = sp.get(BINDINGS_Q.stage);
  const pool = stage === LEDGER_ARCHIVED ? all.filter((b) => b.archived) : live;
  const cur = parseLedgerCursor(sp.get(BINDINGS_Q.before));
  const limit = clampInt(sp.get(BINDINGS_Q.limit), BINDINGS_PAGE_DEFAULT, BINDINGS_PAGE_MAX) || BINDINGS_PAGE_DEFAULT;
  const pick = (b: Binding) =>
    stage === LEDGER_ARCHIVED ||
    (stage === LEDGER_FAKE ? fake.has(ledgerKey(b)) : stage === LEDGER_WAITING || stage === LEDGER_REJECTED ? ledgerFlag(b) === stage : !stage || !(BINDING_STAGES as readonly string[]).includes(stage) || b.stage === stage);
  const after = (b: Binding) => !cur || b.updatedAt < cur.at || (b.updatedAt === cur.at && b.seq < cur.seq);
  const hits = pool.filter((b) => pick(b) && after(b));
  const page = hits.slice(0, limit);
  // 登记的行没有群消息, seq 是登记时刻, 不拿去查消息
  const evs = new Map((await core.store.bySeqs(page.filter((b) => !isLedgerRoom(b.room)).map((b) => b.seq))).map((e) => [e.seq, e]));
  const rows: LedgerRow[] = page.map((b) => {
    const roomTitle = isLedgerRoom(b.room) ? ledgerRoomTitle(b) : core.chats.chat(b.room)?.title;
    const topicTitle = b.topic ? core.chats.topics.get(b.topic)?.title : undefined;
    const s = isLedgerRoom(b.room) ? b.said : said(evs.get(b.seq));
    return { ...b, ...(roomTitle ? { roomTitle } : {}), ...(topicTitle ? { topicTitle } : {}), ...(s ? { said: s } : {}), ...ledgerItems(b, open), fakeDone: fake.has(ledgerKey(b)) };
  });
  const next = hits.length > limit ? ledgerCursor(page[page.length - 1]!) : undefined;
  const summary = { ...judged.summary, archived: all.length - live.length };
  return { rows, evs, ledger: { rows, summary, known: open.known, ...(next ? { next } : {}) } };
}

/** 写接口回的一行 (#2622): 与总账里同一种行, 只算这一句。 */
export async function ledgerRowOf(core: Core, viewer: string, b: Binding): Promise<LedgerRow> {
  return (await ledgerPage(core, viewer, [b], new URLSearchParams(b.archived ? { [BINDINGS_Q.stage]: LEDGER_ARCHIVED } : {}))).rows[0]!;
}

/** GET /api/v1/bindings[?stage=<阶段|fake|waiting|rejected|archived>&before=<游标>&limit=N]: 读不到的群整群不出现, 计数也不算; 登记的行只有登记的主人看得到。 */
export async function listBindings(c: ReqCtx): Promise<Response> {
  const core = c.core;
  const viewer = ownAccount(c) ?? "";
  const seen = new Map<string, boolean>();
  const check = (room: string) => (isLedgerRoom(room) ? !!viewer && room === ledgerRoomOf(viewer) : canRead(core, c.who, room));
  const sees = (room: string) => seen.get(room) ?? (seen.set(room, check(room)), seen.get(room)!);
  const all = core.chats.bindings
    .all()
    .filter((b) => sees(b.room))
    .sort(ledgerNewer);
  const { ledger } = await ledgerPage(core, viewer, all, c.url.searchParams);
  return json(ledger satisfies BindingLedger);
}

const WHAT = "读落实总账";
const READ = "read";

/**
 * GET /api/v1/ctx/ledger[?room=<群>][&topic=<议题>][&stage=..&before=..&limit=N] (#2259, op read.ledger, 切点 op.read.ledger.run): 要 read;
 * 令牌范围内的原话绑定, 议题范围的令牌只给它的议题; 每行带已发的落实提醒 (notices), Agent 不靠主人截图就能核总账推进与通知幂等。
 */
export async function ctxLedger(c: CtxReq): Promise<Response> {
  const core = c.core;
  if (!c.grant.perms.includes(READ)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(READ));
  const q = c.url.searchParams;
  const rawTopic = q.get(CTX_LEDGER_Q.topic);
  const topicId = rawTopic === null ? undefined : Number(rawTopic);
  if (topicId !== undefined && !isTopicId(topicId)) throw bad("topic 是议题 id (正整数)");
  const topic = topicId !== undefined ? core.chats.topics.get(topicId) : undefined;
  if (topicId !== undefined && !topic) throw gone();
  const room = topic?.room ?? q.get(CTX_LEDGER_Q.room) ?? undefined;
  const reach = await topicReach(core, c.grant);
  const rd = await guardedReader(c);
  // 令牌主人登记的行 (#2622), 执行者据此读到打回的那句话
  const mine = ledgerRoomOf(c.grant.uid);
  const sees = (r: string) => (isLedgerRoom(r) ? r === mine : rd.sees(r));
  if (room && !sees(room)) throw topic ? gone() : roomDenied();
  if (topic && reach && !reach.stream && !reach.topics.has(topic.id)) throw gone();
  const inReach = (b: Binding) => !reach || reach.stream || (b.topic !== undefined && reach.topics.has(b.topic));
  const all = core.chats.bindings
    .all()
    .filter((b) => (room ? b.room === room : sees(b.room)) && (!topic || b.topic === topic.id) && inReach(b))
    .sort(ledgerNewer);
  for (const r of new Set(all.map((b) => b.room))) if (!isLedgerRoom(r)) noteRead(rd, r, WHAT);
  const { rows, evs, ledger } = await ledgerPage(core, c.grant.uid, all, q);
  const withNotices = [];
  for (const r of rows) withNotices.push({ ...r, notices: await sentNotices(core, r, evs.get(r.seq)) });
  return json({ ...ledger, rows: withNotices } satisfies CtxLedger);
}
