import { checkPrompt, PATH_PROMPTS, promptDef, promptPreview, PROMPT_DEFS, type PromptDef, type PromptItem, type PromptOverride } from "@hx-aioa/protocol";
import { useLoc } from "../../app/router";
import { STORAGE_REFRESH } from "../../core/constants";
import { PageHeader } from "../kit/Panes";
import Prompts from "./Prompts";

// 只在 vite dev 且地址带 ?prmock 时由 main.tsx 加载: 不登录, 用仓库里的默认正文看提示词页 (#313), 截图自检用, 生产包里剔除
const RAW = import.meta.glob<string>("../../../../../server/src/prompts/*.md", { query: "?raw", import: "default", eager: true });
const DEFAULTS: Record<string, string> = Object.fromEntries(Object.entries(RAW).map(([p, t]) => [p.slice(p.lastIndexOf("/") + 1, -".md".length), t.replace(/\n$/, "")]));
const AT = Date.now() - 3_600_000;
const overrides = new Map<string, PromptOverride>([
  ["chat-agent-guide", { text: `${DEFAULTS["chat-agent-guide"]}\n- 每次干完活在群里用一句话说清做了什么。`, at: AT, by: "u1" }],
  ["setup-role-task", { text: "你按定时做下面的任务, 结果发到这个群; 没有新东西就不出声。", at: AT, by: "u1" }],
]);

function itemOf(def: PromptDef): PromptItem {
  const o = overrides.get(def.id);
  const effective = o?.text ?? DEFAULTS[def.id] ?? "";
  return { def, default: DEFAULTS[def.id] ?? "", ...(o ? { override: o } : {}), effective, preview: promptPreview(effective, def) };
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  if (!url.pathname.includes("/api/")) return real(input, init);
  if (url.pathname.endsWith("/auth/refresh")) return Response.json({ access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: { id: "u1", name: "hx", display: "HX", role: "owner" } });
  if (url.pathname === PATH_PROMPTS) return Response.json({ prompts: (PROMPT_DEFS as readonly PromptDef[]).map(itemOf) });
  const def = promptDef(decodeURIComponent(url.pathname.slice(PATH_PROMPTS.length + 1)));
  if (!def) return Response.json({ error: "没有这个提示词", code: "not_found" }, { status: 404 });
  if (init?.method === "DELETE") overrides.delete(def.id);
  else {
    const text = (JSON.parse(String(init?.body ?? "{}")) as { text: string }).text;
    const bad = checkPrompt(text, def);
    if (bad) return Response.json({ error: bad, code: "bad_request" }, { status: 400 });
    overrides.set(def.id, { text, at: Date.now(), by: "u1" });
  }
  return Response.json({ item: itemOf(def) });
};
localStorage.setItem(STORAGE_REFRESH, "mock");

export default function PromptsHarness() {
  const loc = useLoc();
  return (
    <div className="flex h-screen flex-col bg-background">
      <PageHeader title="提示词" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl p-3 pb-6">
          <Prompts arg={loc.path[1]} />
        </div>
      </div>
    </div>
  );
}
