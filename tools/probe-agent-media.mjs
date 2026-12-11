// 提示词附件按 Agent 的 promptCapabilities 适配, 以及 Agent 自己跑的命令的输出 (对齐 t3code providerMessageTextWithAttachmentPaths / applyAcpAgentTerminalUpdate)
import fs from "node:fs";
import path from "node:path";
import { say } from "./probe-agent-prompts.mjs";

const ATTACH_DIR = "attachments";
const MIME_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "audio/wav": "wav", "audio/mpeg": "mp3", "audio/ogg": "ogg" };
const SAFE_NAME = /[^\w.\-\u4e00-\u9fff]+/g;
const NAME_MAX = 60;
const IMAGE = "image";
const AUDIO = "audio";
const TEXT = "text";
const FILE = "file";
const P = "probe-attachments";
const KIND_NAME = { [IMAGE]: "图片", [AUDIO]: "音频", [FILE]: "文件" };

const attachDir = (s) => path.join(s.core.store.home, ATTACH_DIR, s.id);

// 附件落盘: 文件名 = 时间 + 序号 + 原名 (去掉怪字符), 扩展名按 mime
function save(s, b, n) {
  const dir = attachDir(s);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  // 原名带扩展名就用它 (xlsx 的 mime 很长), 否则按 mime
  const own = /\.(\w{1,10})$/.exec(String(b.name ?? ""))?.[1];
  const ext = own ?? MIME_EXT[b.mimeType] ?? b.mimeType?.split("/")[1]?.replace(SAFE_NAME, "") ?? "bin";
  const base = String(b.name ?? b.type).replace(/\.[^.]+$/, "").replace(SAFE_NAME, "_").slice(0, NAME_MAX) || b.type;
  const file = path.join(dir, `${Date.now().toString(36)}-${n}-${base}.${ext}`);
  fs.writeFileSync(file, Buffer.from(b.data, "base64"), { mode: 0o600 });
  return file;
}

const savedText = (kind, name, file) => ({ type: TEXT, text: say(P, "saved", { kind: KIND_NAME[kind], name, file }) });
const failedText = (kind, name, e) => ({ type: TEXT, text: say(P, "failed", { kind: KIND_NAME[kind], name, err: e.message }) });

// 发给 Agent 前: Agent 不收图片 / 音频时存成文件, 换成带路径的一句话 (Agent 用自己的读文件工具看);
// 不收内嵌资源 (embeddedContext) 时, 有文字的展开成文字, 没有的换成 resource_link。ACP 要求所有 Agent 都收 text 与 resource_link
export function adaptPrompt(s, blocks) {
  if (!Array.isArray(blocks)) return blocks;
  const pc = s.info.caps?.agent?.promptCapabilities ?? {};
  let n = 0;
  return blocks.map((b) => {
    if (!b || typeof b !== "object") return b;
    if ((b.type === IMAGE || b.type === AUDIO) && typeof b.data === "string" && !pc[b.type]) {
      try {
        return savedText(b.type, b.name ?? b.type, save(s, b, ++n));
      } catch (e) {
        return failedText(b.type, b.name ?? b.type, e);
      }
    }
    if (b.type === IMAGE && typeof b.uri === "string" && !pc.image) return { type: "resource_link", uri: b.uri, name: b.name ?? IMAGE };
    // 二进制文件 (网页附的 PDF, 压缩包 ...): 一律落盘给路径, Agent 用自己的工具读
    if (b.type === "resource" && typeof b.resource?.blob === "string") {
      const name = b.name ?? path.basename(String(b.resource.uri ?? "file"));
      try {
        return savedText(FILE, name, save(s, { type: FILE, name, mimeType: b.resource.mimeType, data: b.resource.blob }, ++n));
      } catch (e) {
        return failedText(FILE, name, e);
      }
    }
    if (b.type === "resource" && !pc.embeddedContext) {
      const r = b.resource ?? {};
      if (typeof r.text === "string") return { type: TEXT, text: say(P, "inline", { name: r.uri ?? b.name ?? "", text: r.text }) };
      if (typeof r.uri === "string") return { type: "resource_link", uri: r.uri, name: b.name ?? path.basename(r.uri) };
    }
    // name 不是 ACP 图片 / 资源块的字段, 网页显示用; 发给 Agent 前去掉
    if ((b.type === IMAGE || b.type === "resource") && "name" in b) {
      const { name: _n, ...rest } = b;
      return rest;
    }
    return b;
  });
}

export function dropAttachments(s) {
  fs.rmSync(attachDir(s), { recursive: true, force: true });
}

// Agent 自己跑的命令 (codex-acp: content 里 {type:"terminal", terminalId} 但终端不是客户端建的), 输出在 _meta 里流过来:
//   terminal_output_delta {data} (增量) / terminal_output {data} (codex 旧版, 同为增量) / terminal_exit {exit_code, signal}
// 探针按 terminalId 攒着 (有上限), tool/output 补全量时用
const AGENT_TERM_MAX = 256 * 1024;
const AGENT_TERM_KEEP = 64;

export function agentTermUpdate(s, u) {
  const meta = u?._meta;
  if (!meta || typeof meta !== "object") return;
  const delta = meta.terminal_output_delta ?? meta.terminal_output;
  const exit = meta.terminal_exit;
  const tid = delta?.terminal_id ?? exit?.terminal_id ?? meta.terminal_info?.terminal_id ?? u.toolCallId;
  if (!tid || (!delta && !exit)) return;
  s.agentTerms = s.agentTerms ?? new Map();
  const t = s.agentTerms.get(tid) ?? { output: "", truncated: false, exitStatus: null };
  if (typeof delta?.data === "string") {
    t.output += delta.data;
    if (t.output.length > AGENT_TERM_MAX) {
      t.output = t.output.slice(-AGENT_TERM_MAX);
      t.truncated = true;
    }
  }
  if (exit) t.exitStatus = { exitCode: exit.exit_code ?? null, signal: exit.signal ?? null };
  s.agentTerms.delete(tid);
  s.agentTerms.set(tid, t);
  if (s.agentTerms.size > AGENT_TERM_KEEP) s.agentTerms.delete(s.agentTerms.keys().next().value);
}

export const agentTermOutput = (s, tid) => s.agentTerms?.get(tid) ?? null;

// 探针重启后内存里没有了: 从日志里这个调用的更新重新拼
export function agentTermFromLog(s, toolCallId) {
  const shadow = { agentTerms: new Map() };
  for (const u of s.log.toolUpdates?.(toolCallId) ?? []) agentTermUpdate(shadow, u);
  return shadow.agentTerms.size ? [...shadow.agentTerms.values()].at(-1) : null;
}
