import type { Envelope } from "@hx-aioa/protocol";

// ev 行与信封互转 (从 store.ts 挪出, 规范 4.1 行数): 库里 body 不存 seq, 读回时用行的 seq
export type Row = { seq: number; body: string };

export function strip(ev: Envelope): string {
  const { seq: _seq, ...rest } = ev;
  return JSON.stringify(rest);
}

export function parse(row: Row): Envelope {
  return { ...(JSON.parse(row.body) as Envelope), seq: row.seq };
}

export function first(rows: Row[]): Envelope | null {
  const r = rows[0];
  return r ? parse(r) : null;
}
