// 探针一键更新的进度 (#206): 探针更新时上报阶段, Hub 原样转给在看这台主机的客户端 (带上主体), 主机页据此画整体进度。
// 旧探针不报, 页面只能靠 hosts 帧里 pv 变新判断完成。
export const PROBE_UPDATE_STAGES = ["download", "restart", "error"] as const;
export type ProbeUpdateStage = (typeof PROBE_UPDATE_STAGES)[number];
// download: 已下载 done / total 个文件; restart: 文件已换好, 马上退出由守护进程拉起; error: 更新失败, 旧版本继续跑
export type ProbeUpdateStatusFrame = { t: "probe_update_status"; subject: string; stage: ProbeUpdateStage; done?: number; total?: number; err?: string };
// 一台主机从发出更新到回到新版本, 超过这么久算失败
export const PROBE_UPDATE_TIMEOUT_MS = 120_000;
const MAX_SUBJECT = 64;
const MAX_ERR = 200;
const MAX_FILES = 1000;

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_FILES;

export function parseProbeUpdateStatus(f: Record<string, unknown>): ProbeUpdateStatusFrame | null {
  if (typeof f.subject !== "string" || !f.subject || f.subject.length > MAX_SUBJECT) return null;
  if (!(PROBE_UPDATE_STAGES as readonly unknown[]).includes(f.stage)) return null;
  const out: ProbeUpdateStatusFrame = { t: "probe_update_status", subject: f.subject, stage: f.stage as ProbeUpdateStage };
  if (isCount(f.done) && isCount(f.total) && f.done <= f.total) Object.assign(out, { done: f.done, total: f.total });
  if (typeof f.err === "string") out.err = f.err.slice(0, MAX_ERR);
  return out;
}
