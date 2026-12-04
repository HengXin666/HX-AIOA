import { checkPrompt, PATH_PROMPT_ASSEMBLED, PATH_PROMPTS, promptDef, promptPreview, PROMPT_DEFS, renderPrompt, type AssembledPrompt, type PromptDef, type PromptItem, type PromptOverride } from "@hx-aioa/protocol";
import { STORAGE_REFRESH } from "../../core/constants";
import { PageHeader } from "../kit/Panes";
import Prompts from "./Prompts";

// 只在 vite dev 且地址带 ?prmock 时由 main.tsx 加载: 不登录, 用仓库里的默认正文看提示词页 (#313), 截图自检用, 生产包里剔除
const RAW = import.meta.glob<string>("../../../../../server/src/prompts/*.md", { query: "?raw", import: "default", eager: true });
const DEFAULTS: Record<string, string> = Object.fromEntries(Object.entries(RAW).map(([p, t]) => [p.slice(p.lastIndexOf("/") + 1, -".md".length), t.replace(/\n$/, "")]));
const AT = Date.now() - 3_600_000;
const overrides = new Map<string, PromptOverride>([
  ["guide", { text: `${DEFAULTS["guide"]}\n- 每次干完活在群里用一句话说清做了什么。`, at: AT, by: "u1" }],
  ["ctx-grant", { text: `${DEFAULTS["ctx-grant"]}\n4. 回帖先给结论。`, at: AT, by: "u1" }],
]);
const STALE = [{ id: "setup-role-task", override: { text: "你按定时做下面的任务, 结果发到这个群; 没有新东西就不出声。", at: AT, by: "u1" }, reason: "注册表里已经没有这条 (提示词合并或改名了), 正文不再生效" }];
const PLUGIN_PROMPT = "你是主人的 \"点子整理员\", 群 \"{{title}}\"。主人在这里随手丢想法和要做的事, 你整理成待办。";

// 拼好的全文: 用示例值在浏览器里拼一份, 形状与服务端一样
function assembled(plugin: boolean): AssembledPrompt {
  const eff = (id: string) => overrides.get(id)?.text ?? DEFAULTS[id] ?? "";
  const vars = (id: string) => Object.fromEntries((promptDef(id)?.vars ?? []).map((v) => [v.name, v.sample]));
  const task = renderPrompt(eff("plugin-task"), { ...vars("plugin-task"), body: renderPrompt(PLUGIN_PROMPT, { title: "点子待办" }), gh: "" });
  const feed = renderPrompt(eff("feed-format"), vars("feed-format"));
  const guide = renderPrompt(eff("guide"), { ...vars("guide"), title: plugin ? "点子待办" : "福利羊毛", feed: plugin ? "" : feed, plugin: plugin ? task : "" });
  const setup = renderPrompt(eff("setup-again"), { ...vars("setup-again"), ...(plugin ? { plugin: "点子待办", task: "" } : {}) });
  const parts: AssembledPrompt["parts"] = [{ kind: "prompt", id: "guide", title: "专属指令" }, ...(plugin ? [{ kind: "prompt" as const, id: "plugin-task" as const, title: "插件任务" }, { kind: "plugin" as const, id: "hengxin666.todo", name: "点子待办", source: "插件 点子待办 (hengxin666.todo) 自带的 prompt.md, 装插件时从插件源取的, 归插件维护", text: PLUGIN_PROMPT }] : [{ kind: "prompt" as const, id: "feed-format" as const, title: "信息流推送格式" }]), { kind: "prompt", id: "setup-again", title: "接入语: 重新设置" }];
  const targets = [{ channel: "c_demo", title: "福利羊毛", key: "k1", name: "羊毛助手", skill: true }];
  return { label: plugin ? "示例群 + 插件 点子待办" : "示例群 福利羊毛 (信息流)", sample: true, guide, setup, parts, targets, plugins: [{ id: "hengxin666.todo", name: "点子待办" }] };
}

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
  if (url.pathname === PATH_PROMPTS) return Response.json({ prompts: (PROMPT_DEFS as readonly PromptDef[]).map(itemOf), stale: STALE });
  if (url.pathname === PATH_PROMPT_ASSEMBLED) return Response.json(assembled(url.searchParams.has("plugin")));
  const id = decodeURIComponent(url.pathname.slice(PATH_PROMPTS.length + 1));
  const def = promptDef(id);
  if (!def && init?.method === "DELETE" && STALE.some((x) => x.id === id)) {
    STALE.splice(0);
    return Response.json({ ok: true });
  }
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
  return (
    <div className="flex h-screen flex-col bg-background">
      <PageHeader title="提示词" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-5xl p-3 pb-6">
          <Prompts />
        </div>
      </div>
    </div>
  );
}
