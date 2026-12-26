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
