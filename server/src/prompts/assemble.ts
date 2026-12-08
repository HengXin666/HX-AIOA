import { feedTagsOf, PROMPT_DEFS, type AssembledPart, type AssembledPrompt, type AssembleTarget, type ChatAgent, type ChatView, type FeedTag, type PromptId } from "@hx-aioa/protocol";
import { agentGuide, setupFor } from "../agent-prompt";
import { guideFor } from "../agent-sync";
import { setupPlugin } from "../api-chats";
import type { Core } from "../core";
import { renderTask } from "../plugins/store";

// 提示词页的 "拼好的全文" (#313): 定时巡群的云 Agent真正收到的专属指令与重新设置用的接入语, 标出用到了哪些文档与插件自带的 prompt.md
const SAMPLE_CHANNEL = "c_demo";
const SAMPLE_TITLE = "福利羊毛";
const SAMPLE_TAGS: FeedTag[] = [
  { id: "deal", label: "福利", desc: "限时优惠与羊毛" },
  { id: "oss", label: "开源", desc: "开源项目与工具" },
];
const sampleAgent = (plugin?: string): ChatAgent => ({ keyId: "sample", sourceId: "sample", name: "羊毛助手", reads: [SAMPLE_CHANNEL, "c2"], created: 0, ...(plugin ? { plugin } : {}) });

export type AssembleQuery = { channel?: string; key?: string; plugin?: string };

const doc = (id: PromptId): AssembledPart => ({ kind: "prompt", id, title: PROMPT_DEFS.find((d) => d.id === id)!.title });

function targets(core: Core): AssembleTarget[] {
  return core.chats.chats().flatMap((m) =>
    (m.agents ?? []).map((a) => ({ channel: m.channel, title: m.title || m.channel, key: a.keyId, name: a.name, ...(a.plugin ? { plugin: a.plugin } : {}), ...(a.mode ? { mode: a.mode } : {}), skill: !!(a.setup || a.skills) })),
  );
}

// 用到了哪些文档: 专属指令, 信息流群的推送格式, 插件群的插件任务与插件自带的 prompt.md, 接入语
function partsOf(core: Core, view: ChatView | undefined, plugin: string | undefined, push: boolean): AssembledPart[] {
  const tpl = plugin ? core.plugins.template(plugin) : undefined;
  return [
    doc("guide"),
    ...(view === "feed" ? [doc("feed-format")] : []),
    ...(plugin && tpl ? [doc("plugin-task"), { kind: "plugin" as const, id: plugin, name: tpl.name, source: `插件 ${tpl.name} (${plugin}) 自带的 prompt.md, 装插件时从插件源取的, 归插件维护`, text: tpl.prompt }] : []),
    doc(push ? "push-setup-again" : "setup-again"),
  ];
}

export function assemble(core: Core, base: string, q: AssembleQuery): AssembledPrompt | string {
  const all = targets(core);
  const plugins = core.plugins.list().flatMap((p) => {
    const t = core.plugins.template(p.id);
    return t ? [{ id: p.id, name: t.name }] : [];
  });
  const common = { targets: all, plugins };
  if (q.channel || q.key) {
    const meta = q.channel ? core.chats.chat(q.channel) : null;
    const agent = meta?.agents?.find((a) => a.keyId === q.key);
    if (!meta || !agent) return "没有这个云 Agent";
    const title = meta.title || meta.channel;
    const setup = setupFor(base, { title, channel: title, setup: agent.setup ?? 1, auto: agent.autoMajor, mode: agent.mode, view: meta.view, plugin: setupPlugin(core, agent.plugin) }, core.prompts);
    return { label: `${title} · ${agent.name}`, sample: false, guide: guideFor(core, base, meta.channel, agent).text, setup, parts: partsOf(core, meta.view, agent.plugin, agent.mode === "push"), ...common };
  }
  const tpl = q.plugin ? core.plugins.template(q.plugin) : undefined;
  if (q.plugin && !tpl) return "没有装这个插件, 或它没有自带提示词";
  const title = tpl?.name ?? SAMPLE_TITLE;
  const view: ChatView | undefined = tpl ? undefined : "feed";
  const task = tpl && q.plugin ? renderTask(tpl.name, tpl.prompt, base, SAMPLE_CHANNEL, title, false, core.prompts) : undefined;
  const guide = agentGuide(base, SAMPLE_CHANNEL, title, sampleAgent(q.plugin), task, view, view ? feedTagsOf({ feedTags: SAMPLE_TAGS }).tags : [], core.prompts).text;
  const plugin = tpl && q.plugin ? { name: tpl.name, task: core.plugins.job(q.plugin)?.task } : undefined;
  const setup = setupFor(base, { title, channel: title, setup: 1, view, plugin, ...(plugin ? {} : { task: "整理最新帖子" }) }, core.prompts);
  return { label: tpl ? `示例群 + 插件 ${tpl.name}` : `示例群 ${SAMPLE_TITLE} (信息流)`, sample: true, guide, setup, parts: partsOf(core, view, q.plugin, false), ...common };
}
