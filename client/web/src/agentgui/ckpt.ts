// 每轮快照 (对齐 t3code checkpoint 撤销): 探针在每轮开始前给 cwd 拍快照, 时间线每条用户消息可 "回到这一轮之前"
import type { AgCkptFile, AgCkptList, AgCkptRevert } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import type { HostConn } from "./conn";

export type { AgCkptFile, AgCkptList, AgCkptRevert };
// 探针回退后记进日志的一条, 时间线据此留一行 (与 tools/probe-agent-ckpt.mjs 同值)
export const CKPT_NOTE = "_hx/ckpt_revert";
export const TXT_CKPT_BUSY = "这一轮还在进行, 先停下再回退";
// 确认框里最多列这么多个文件, 其余只报个数
export const CKPT_SHOW_FILES = 12;
const STATUS_ZH: Record<string, string> = { A: "恢复", D: "删除", M: "改回" };

// 用户消息 id 是 t<seq>-u (toAgent.ts); 本机还没回包的消息 (小数 seq) 没有快照
export function seqOfMessage(id: string): number | null {
  const m = /^t(\d+)-u$/.exec(id);
  return m ? Number(m[1]) : null;
}

export const statusZh = (s: string): string => STATUS_ZH[s] ?? STATUS_ZH.M!;

export function statLine(files: AgCkptFile[]): string {
  if (!files.length) return "工作区和那时一样, 没有要改的文件";
  const add = files.reduce((a, f) => a + f.add, 0);
  const del = files.reduce((a, f) => a + f.del, 0);
  return `${files.length} 个文件 +${add} -${del}`;
}

export function noteText(p: { goal?: unknown; files?: unknown }): string {
  const at = typeof p.goal === "string" && p.goal ? `已回到 "${p.goal}" 这一轮之前` : "已回到这一轮之前";
  const n = Number(p.files) || 0;
  return n ? `${at}, 还原了 ${n} 个文件` : `${at}, 工作区没有改动`;
}

export const ckptPreview = (conn: HostConn, sid: string, seq: number) => conn.hx<AgCkptList>("ckpt/list", { sid, seq });
export const ckptRevert = (conn: HostConn, sid: string, seq: number) => conn.hx<AgCkptRevert>("ckpt/revert", { sid, seq });

// 有快照的轮 (seq 集合); turns 变化 (新一轮开始) 时重取; 旧探针不认识方法时为空, 按钮不出现
export function useCkpts(conn: HostConn, sid: string, turns: number, bump: number): Set<number> {
  const [seqs, setSeqs] = useState<Set<number>>(() => new Set());
  useEffect(() => {
    let live = true;
    conn
      .hx<AgCkptList>("ckpt/list", { sid })
      .then((r) => live && setSeqs(new Set(r.items.map((x) => x.seq))))
      .catch(() => live && setSeqs(new Set()));
    return () => {
      live = false;
    };
  }, [conn, sid, turns, bump]);
  return seqs;
}
