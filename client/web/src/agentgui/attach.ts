import { IMAGE_MAX_BYTES } from "./constants";
import type { ContentBlock } from "./types";

// 输入框附件 -> ACP 内容块 (照 t3code attachmentUploadQueue + AttachmentFilePreview):
//   图片 -> image; 能按 UTF-8 读的小文件 -> resource.text (Agent 不收内嵌资源时探针展开成文字);
//   其余 (PDF, 压缩包 ...) -> resource.blob, 探针落盘给 Agent 路径
export const FILE_MAX_BYTES = IMAGE_MAX_BYTES;
export const TEXT_INLINE_MAX = 512 * 1024;
// 提示词长度上限 (t3code ComposerPromptLengthValidation): 超过就不发, 说明原因
export const PROMPT_MAX_CHARS = 200_000;
export const PROMPT_WARN_CHARS = 150_000;
const NUL = "\u0000";

const b64 = (buf: ArrayBuffer): string => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** 字节能不能当文字: UTF-8 解得开且没有 NUL */
export function asText(buf: ArrayBuffer): string | null {
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return t.includes(NUL) ? null : t;
  } catch {
    return null;
  }
}

export async function fileBlock(f: File): Promise<ContentBlock> {
  const name = f.name || (f.type.startsWith("image/") ? "图片" : "文件");
  if (f.size > FILE_MAX_BYTES) throw new Error(`${name} 超过 ${FILE_MAX_BYTES >> 20} MB`);
  const buf = await f.arrayBuffer();
  if (f.type.startsWith("image/")) return { type: "image", mimeType: f.type, data: b64(buf), name };
  const uri = `file:///${encodeURIComponent(name)}`;
  const text = f.size <= TEXT_INLINE_MAX ? asText(buf) : null;
  if (text !== null) return { type: "resource", name, resource: { uri, mimeType: f.type || "text/plain", text } };
  return { type: "resource", name, resource: { uri, mimeType: f.type || "application/octet-stream", blob: b64(buf) } };
}

/** 长度校验: 超过上限返回原因 */
export function promptTooLong(text: string): string {
  return text.length > PROMPT_MAX_CHARS ? `消息有 ${text.length.toLocaleString()} 字, 超过上限 ${PROMPT_MAX_CHARS.toLocaleString()}; 大段内容改成附件发` : "";
}

const CONTEXT_MAX = 20_000;
/** 终端选中的输出带进输入框: 去掉行尾空白, 太长留尾部, 包成代码块 */
export function termContext(sel: string): string {
  let t = sel.replace(/[ \t]+$/gm, "").replace(/^\n+|\n+$/g, "");
  if (t.length > CONTEXT_MAX) t = `…\n${t.slice(-CONTEXT_MAX)}`;
  return `终端输出:\n\`\`\`\n${t}\n\`\`\`\n`;
}
