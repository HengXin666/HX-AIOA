// hxaioa ctx kb (#953): 工作区知识库检索 (服务端切点 ws.knowledge.search), 用外接令牌; 回复里按 [kb:来源:引用] 写出处
import { ApiError, call } from "./http.mjs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_CTX_KB as PATH_KB } from "./paths.gen.mjs";

// 来源 protocol/src/v1/kb.ts PATH_CTX_KB / KB_Q / kbCite
export { PATH_KB };
const HINT = '用法: hxaioa ctx kb "<问句>" [--source topic,handoff,pick] [--limit n] [--json]';
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
export const kbCite = (h) => `[kb:${h.source}:${h.ref}]`;

/** 命中给人读: 引用在前, 标题, 一行摘录; 没有就直说, 不让 Agent 编。 */
export function kbText(r) {
  if (!r.hits?.length) return `(知识库里没查到 "${r.q}"; 别凭印象说 "之前定过")`;
  return r.hits.map((h) => `${kbCite(h)} ${h.title}\n  ${h.snippet}`).join("\n") + "\n\n(回复里引用时原样写上面的 [kb:...])";
}

export function kbSub(ready) {
  return {
    async kb(p, v, words) {
      const q = words.join(" ").trim();
      if (!q) throw new ApiError(0, HINT);
      const qs = new URLSearchParams({ q, ...(v.source ? { source: String(v.source) } : {}), ...(v.limit ? { limit: String(v.limit) } : {}) });
      const r = await call(ready(p), "GET", `${PATH_KB}?${qs}`);
      out(v.json ? JSON.stringify(r, null, 2) : kbText(r));
    },
  };
}
