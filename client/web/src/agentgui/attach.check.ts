// 输入框附件自测: node --import tsx client/web/src/agentgui/attach.check.ts (不进应用包)
import { asText, fileBlock, FILE_MAX_BYTES, PROMPT_MAX_CHARS, promptTooLong } from "./attach";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

ok(asText(enc("你好 world")) === "你好 world", "UTF-8 文字读得出");
ok(asText(new Uint8Array([0xff, 0xfe, 0x00]).buffer) === null, "非法 UTF-8 不算文字");
ok(asText(enc("a\u0000b")) === null, "带 NUL 的不算文字");
const txt = await fileBlock(new File(["console.log(1)\n"], "a.js", { type: "text/javascript" }));
ok(txt.type === "resource" && txt.resource?.text === "console.log(1)\n" && txt.name === "a.js" && txt.resource.uri === "file:///a.js", "文本文件 -> resource.text");
const bin = await fileBlock(new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff])], "说明.pdf", { type: "application/pdf" }));
ok(bin.type === "resource" && bin.resource?.blob === btoa("%PDF\u0000\u00ff") && !bin.resource.text && bin.resource.uri === `file:///${encodeURIComponent("说明.pdf")}`, "二进制 -> resource.blob");
const img = await fileBlock(new File([new Uint8Array([1, 2, 3])], "x.png", { type: "image/png" }));
ok(img.type === "image" && img.data === btoa("\u0001\u0002\u0003") && img.name === "x.png", "图片 -> image");
const big = await fileBlock(new File([new Uint8Array(FILE_MAX_BYTES + 1)], "big.bin")).then(() => "", (e: Error) => e.message);
ok(/超过 5 MB/.test(big), `太大的拒绝: ${big}`);
ok(promptTooLong("x".repeat(PROMPT_MAX_CHARS)) === "" && /超过上限/.test(promptTooLong("x".repeat(PROMPT_MAX_CHARS + 1))), "长度上限");
console.log(`附件自测 ${n} 项通过`);
