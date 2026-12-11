// 探针发给 Agent 的文字 (#313): 默认随探针带 (从服务端同一批 .md 生成), 连上 Hub 时换成主账号改过的生效正文
import { PROBE_PROMPT_DEFAULTS } from "./probe-agent-prompts-default.mjs";

const PATH_PROBE_PROMPTS = "/api/v1/probe-prompts";
const VAR_RE = /\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g;
let book = PROBE_PROMPT_DEFAULTS;

/** 取一节并代入 {{变量}} (只换给了的, 同 protocol fillVars); Hub 给的缺这一节时用自带的。 */
export function say(id, key, vars = {}) {
  const text = book[id]?.[key] ?? PROBE_PROMPT_DEFAULTS[id][key];
  return text.replace(VAR_RE, (all, name) => (Object.hasOwn(vars, name) ? String(vars[name]) : all));
}

/** 从 Hub 取生效正文 (GET /api/v1/probe-prompts, 探针的 key, 要 probe:agent); 取不到就留着手上的。 */
export async function loadPrompts({ server, token, ua }) {
  try {
    const res = await fetch(new URL(PATH_PROBE_PROMPTS, server), { headers: { authorization: `Bearer ${token}`, "user-agent": ua } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const next = await res.json();
    if (!next || typeof next !== "object") throw new Error("返回的不是对象");
    book = next;
  } catch (e) {
    console.error(`取提示词失败, 先用手上的: ${e.message}`);
  }
}
