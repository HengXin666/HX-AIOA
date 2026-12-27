import type { Envelope } from "@hx-aioa/protocol";
import { DEVICE_PREFIX, MEMO_GROUP, USER_SOURCE_PREFIX } from "./constants";

// ev 行与信封互转 (从 store.ts 挪出, 规范 4.1 行数): 库里 body 不存 seq, 读回时用行的 seq
export type Row = { seq: number; body: string };

export function strip(ev: Envelope): string {
  const { seq: _seq, ...rest } = ev;
  return JSON.stringify(rest);
}

export function parse(row: Row): Envelope {
  return { ...(JSON.parse(row.body) as Envelope), seq: row.seq };
}

/** 首条 before 之前的 need 行 (升序): 尾巴不够时只补读缺的那段; why 给了是没有尾巴的整读 (语句尾注明原因, 计量里分得开)。 */
export const olderRows = (sql: SqlStorage, before: number, need: number, why?: string): Envelope[] =>
  need <= 0 ? [] : (why === undefined ? sql.exec<Row>("SELECT seq, body FROM ev WHERE seq < ? ORDER BY seq DESC LIMIT ?", before, need) : sql.exec<Row>(`SELECT seq, body FROM ev ORDER BY seq DESC LIMIT ? /* tail ${why} */`, need)).toArray().map(parse).reverse();

const CID_PAGE = 64; // cidHits: 尾巴盖不住窗口时往前一页读几行

/**
 * 重发去重 (#23241): tail 是内存尾巴 (升序)。带 cid 的行 ts 就是落库时刻, 它已在窗口外则 seq 比它小的都更早落库, 不用再往前看;
 * 尾巴里有这样一行就只在尾巴里挑, 不读库; 没有 (窗口里的消息比尾巴多, 或别的行 ts 不是落库时刻) 从尾巴之前按 seq 一页页倒读到有这样一行或读完。
 */
export function cidHits(sql: SqlStorage, tail: Envelope[], cid: string, since: number, over: (l: Envelope[]) => Envelope[]): Envelope[] {
  const hit = (ev: Envelope) => ev.cid === cid && ev.ts >= since;
  const past = (ev: Envelope) => ev.cid !== undefined && ev.ts < since;
  const out = tail.filter(hit);
  if (tail.some(past)) return out;
  for (let before = tail[0]?.seq ?? Number.MAX_SAFE_INTEGER; ; ) {
    const page = olderRows(sql, before, CID_PAGE);
    out.unshift(...over(page.filter(hit)));
    if (page.length < CID_PAGE || page.some(past)) return out;
    before = page[0]!.seq;
  }
}

export function first(rows: Row[]): Envelope | null {
  const r = rows[0];
  return r ? parse(r) : null;
}

/** 事件所属的群: 有 channel 用 channel, 人自己发的 (旧: 设备 id, 新: user:) 进备忘, 否则按来源; 指标不属于任何群。 */
export function groupOf(ev: Envelope): string | null {
  if (ev.kind === "metric") return null;
  if (ev.channel) return ev.channel;
  if (ev.source.id.startsWith(DEVICE_PREFIX) || ev.source.id.startsWith(USER_SOURCE_PREFIX)) return MEMO_GROUP;
  return ev.source.name || ev.source.id;
}
