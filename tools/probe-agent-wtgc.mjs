// worktree 自动清理 (照 t3code worktree 清理策略): 设置 worktreeCleanup = "merged" 时, 每小时扫一遍,
// 删掉 "会话闲了 worktreeIdleDays 天, 分支已并进基分支, 没有没提交的改动" 的 worktree 与分支; 会话本身留着 (标 removed)
import fs from "node:fs";
import { git } from "./probe-agent-git.mjs";
import { worktreeRemove } from "./probe-agent-worktree.mjs";

const DAY_MS = 86_400_000;
const SWEEP_MS = 3_600_000;
const BUSY = new Set(["starting", "running", "waiting"]);
export const CLEANUP = ["off", "merged"];
export const IDLE_DAYS = [1, 90];

async function why(s, days, now) {
  const wt = s.info.worktree;
  if (BUSY.has(s.info.state)) return "会话在跑";
  if (now - (s.info.updated ?? now) < days * DAY_MS) return `闲了不到 ${days} 天`;
  if (!fs.existsSync(wt.path)) return "";
  const dirty = (await git(wt.path, ["status", "--porcelain"]).catch(() => ({ out: "?" }))).out;
  if (dirty) return "有没提交的改动";
  const merged = await git(wt.repo, ["merge-base", "--is-ancestor", wt.branch, wt.base]).then(() => true, () => false);
  return merged ? "" : `分支 ${wt.branch} 还没并进 ${wt.base}`;
}

/** 扫一遍: dry 只列出每个 worktree 会不会被清及原因; 否则按设置真删 (force = 用户点了 "现在清理") */
export async function worktreeSweep(ctx, { dry = false, force = false, now = Date.now() } = {}) {
  const { settings, home } = ctx.store;
  const days = settings.worktreeIdleDays ?? 7;
  const list = [];
  for (const s of ctx.sessions.values()) {
    const wt = s.info.worktree;
    if (!wt || wt.removed) continue;
    const reason = await why(s, days, now);
    const item = { sid: s.id ?? s.info.id, title: s.info.title, branch: wt.branch, base: wt.base, clean: !reason, reason };
    if (!reason && !dry && (force || settings.worktreeCleanup === "merged")) {
      try {
        await worktreeRemove(home, wt, { deleteBranch: true });
        s.set({ worktree: { ...wt, removed: true } });
        item.removed = true;
      } catch (e) {
        item.reason = e.message;
        item.clean = false;
      }
    }
    list.push(item);
  }
  return { list };
}

/** 探针启动后每小时清一次 (设置为 off 时什么都不做) */
export function startSweep(ctx) {
  const tick = () => void (ctx.store.settings.worktreeCleanup === "merged" && worktreeSweep(ctx).catch(() => {}));
  const t = setInterval(tick, SWEEP_MS);
  t.unref?.();
  setTimeout(tick, 60_000).unref?.();
  return () => clearInterval(t);
}
