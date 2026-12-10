// 客户端品牌识别自测: node --import tsx client/web/src/agentgui/brands.check.ts (不进应用包)
import { BRANDS, brandOf } from "./brands";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
ok(brandOf({ id: "claude", kind: "claude", name: "Claude Code", cmd: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"] }) === "claude", "Claude Code 实例");
ok(brandOf({ id: "codex", kind: "codex", name: "Codex", cmd: "npx", args: ["-y", "@agentclientprotocol/codex-acp"] }) === "codex", "Codex 实例");
ok(brandOf({ kind: "custom", name: "Gemini", cmd: "gemini", args: ["--experimental-acp"] }) === "gemini", "Gemini CLI 自定义命令");
ok(brandOf({ id: "dsh", kind: "dsh", name: "DSH", args: ["@openma/deepseek-harness-acp"] }) === "deepseek", "DSH = DeepSeek");
ok(brandOf({ kind: "custom", name: "Qwen", cmd: "qwen", args: ["--acp"] }) === "qwen", "Qwen Code");
ok(brandOf({ kind: "custom", name: "Copilot", cmd: "copilot", args: ["--acp"] }) === "copilot", "GitHub Copilot");
ok(brandOf({ id: "omp", kind: "omp", name: "OMP", cmd: "omp", args: ["acp"] }) === "omp" && brandOf("omp") === "omp", "OMP 实例与会话里的 Agent 名");
ok(brandOf("Hark") === "hark" && brandOf("shark") === null, "Hark 只认整词 (#413)");
ok(brandOf("Claude Code") === "claude" && brandOf("Codex") === "codex", "只给会话里的 Agent 名也认得");
ok(brandOf({ kind: "custom", name: "我的脚本", cmd: "./agent.sh" }) === null && brandOf(undefined) === null, "认不出 -> 通用图标");
ok(brandOf({ kind: "custom", name: "Cursor", cmd: "agent" }) === "cursor" && brandOf("kiro-cli") === "kiro" && brandOf("amp") === "amp" && brandOf("example") === null, "新增的品牌: 命令名也认得, amp 只认整词");
ok(brandOf("decline") === null && brandOf("Cline CLI") === "cline", "cline 只认整词");
ok(Object.values(BRANDS).every((b) => /^[Mm]/.test(b.d) && b.d.length > 24), "路径都在 (OpenCode 的标就是两个方框, 路径最短)");
console.log(`客户端品牌自测通过 ${n} 项`);
