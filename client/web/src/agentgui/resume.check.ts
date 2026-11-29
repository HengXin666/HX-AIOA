// 恢复后发送自测: node --import tsx client/web/src/agentgui/resume.check.ts (不进应用包)
import { needsResume, RESUME_METHOD, sendPrompt } from "./resume";
import type { ContentBlock } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 假探针: 没恢复就收到 prompt 时报 "Agent 未运行", 与真探针一致
function fake(live: boolean) {
  const calls: string[] = [];
  return {
    calls,
    hx<T>(m: string): Promise<T> {
      calls.push(m);
      if (m === RESUME_METHOD) live = true;
      return Promise.resolve({ state: "idle" } as T);
    },
    acpRequest<T>(_sid: string, method: string): Promise<T> {
      calls.push(method);
      return live ? Promise.resolve({ stopReason: "end_turn" } as T) : Promise.reject(new Error("Agent 未运行, 先恢复会话"));
    },
  };
}
const text: ContentBlock[] = [{ type: "text", text: "继续" }];

ok(needsResume("closed") && needsResume("error") && !needsResume("idle") && !needsResume("running") && !needsResume(undefined), "只有 closed / error 需要恢复");

const a = fake(false);
let told = 0;
await sendPrompt(a, "s1", "closed", text, () => told++);
ok(a.calls.join() === `${RESUME_METHOD},session/prompt` && told === 1, `已结束: 先恢复再发 ${a.calls.join()}`);

const b = fake(true);
await sendPrompt(b, "s2", "idle", text);
ok(b.calls.join() === "session/prompt", "在跑: 直接发");

const c = fake(false);
await Promise.all([sendPrompt(c, "s3", "error", text), sendPrompt(c, "s3", "error", text)]);
ok(c.calls.filter((x) => x === RESUME_METHOD).length === 1, "同一会话并发只恢复一次");

const d = fake(false);
const err = await d.acpRequest("s4", "session/prompt").catch((e: Error) => e.message);
ok(String(err).includes("未运行"), "不恢复直接发会被拒 (修复前的现象)");

console.log(`恢复后发送自测通过 ${n} 项`);
