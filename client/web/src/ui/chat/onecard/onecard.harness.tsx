import { PATH_AVATAR, PATH_CHATS, PATH_SETTINGS, type ChatMeta, type Topic } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { setPane } from "../../../app/hooks";
import { appearance, CHAT_FLOW_DEFAULT, CHAT_FLOW_TEXT, CHAT_FLOWS, useChatFlow, type ChatFlow } from "../../../core/appearance";
import { chats } from "../../../core/chats";
import { link } from "../../../core/link";
import { presence } from "../../../core/presence";
import { projects } from "../../../core/projects";
import { MOCK_ME, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../../dev/harness";
import { KitSegment } from "../../kit";
import { adminRoute } from "../../project/admin-mock";
import { Shell } from "../../Shell";
import RAW from "./sample.json";

// ?mock=onecard (#2340 一件事一张卡): 真 Shell + 真 Conversation 打开群 100008 线上片段 (sample.json, 真实消息原文, 见其 说明):
// &flow=before 改前 (现状, 逐条) | after 改后 (默认, 一件事一张卡); &sys=open 展开第一张卡的 系统 N 条; &ctl 右下角开 改前 / 改后 切换; &theme=light 浅色
// &unsure=1 (#2403): 4B 的在线状态带 unsure (服务端问网关忙闲问不清, 退避再问), 头行写 确认中
// 时间按整天平移到今天 (几点几分不变); 我 = 主人 (样例里的 Heng_Xin 换成假账号); 在线状态: 4B 与 探针样式 工作中, B站续9 出错
const params = new URLSearchParams(location.search);
const CH = "1001";
const DAY = 86_400_000;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
type Fx = typeof RAW;
const FX = JSON.parse(JSON.stringify(RAW).replaceAll(RAW.me, MOCK_ME).replaceAll(`"${RAW.channel}"`, `"${CH}"`)) as Fx;
const last = Math.max(...FX.messages.map((m) => m.ts));
const SHIFT = Math.max(0, Math.floor((Date.now() - last) / DAY)) * DAY;
const MESSAGES = FX.messages.map((m) => ({ ...m, ts: m.ts + SHIFT }));
const TOPICS = FX.topics.map((t) => ({ ...t, room: CH, at: t.at + SHIFT, last: t.last + SHIFT })) as unknown as Topic[];
const HX = { id: MOCK_ME, name: "Heng_Xin" };
const BOTS = [...new Map(MESSAGES.filter((m) => m.source.id.startsWith("ctx:")).map((m) => [m.source.id, m.source.name])).entries()].map(([id, name]) => ({ id, name, label: name, kind: "cloud-user", face: {}, issuer: HX, canMention: true, joined: true, mode: "bridge" }));
const MEMBERS = [{ id: MOCK_ME, name: "hengxin", display: "Heng_Xin", role: "owner" }, { id: "u_hark", name: "hark", display: "Hark 实测", role: "member" }];

mockApi({ ...MOCK_USERS[0]!, display: "Heng_Xin" }, (path, init, url) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path.endsWith(`/chats/${CH}/ctx`)) return { bots: BOTS, polls: [], featured: [], templates: [] };
  if (path.endsWith(`/chats/${CH}/mentions`)) {
    const seqs = (url.searchParams.get("seqs") ?? "").split(",");
    return { at: Object.fromEntries(Object.entries(FX.deliveries).filter(([s]) => seqs.includes(s))) };
  }
  if (path.includes(`/chats/${CH}/messages`)) return { messages: MESSAGES, head: MESSAGES[MESSAGES.length - 1]!.seq };
  if (path.includes(`/chats/${CH}/members`)) return { members: MEMBERS.map((u) => ({ ...u, joined: last - 30 * DAY })) };
  if (path.endsWith(`/chats/${CH}/topics`)) return { topics: TOPICS, hidden: 0 };
  const tm = new RegExp(`/chats/${CH}/topics/(\\d+)$`).exec(path);
  if (tm) return { topic: TOPICS.find((t) => t.id === Number(tm[1])), messages: [], edits: [] };
  const r = adminRoute(path, init, url);
  if (path === PATH_CHATS && r) return { chats: (r as { chats: ChatMeta[] }).chats.map((c) => (c.channel === CH ? { ...c, title: "需求开发总群", members: 4, role: "owner", read: MESSAGES[MESSAGES.length - 1]!.seq } : c)) };
  if (r === undefined && (init?.method === "PUT" || init?.method === "PATCH")) return {};
  return r;
});

const flowOf = (v: string | null): ChatFlow => (v === "before" ? "event" : "card");
async function boot(): Promise<void> {
  appearance.set({ chatFlow: flowOf(params.get("flow")) === CHAT_FLOW_DEFAULT ? null : flowOf(params.get("flow")) });
  setPane(false);
  await mockSignIn();
  chats.attach();
  projects.attach();
  await projects.reload();
  projects.enter("j:product");
  await chats.loadChats().catch(() => undefined);
  location.hash = `#/chat/${CH}`;
  presence.attach();
  const now = Date.now();
  const unsure = (i: number) => (params.has("unsure") && i === 0 ? { turn: "replying", unsure: true } : {});
  link.frames.emit({ t: "presence", channel: CH, listening: [], typing: FX.presence.map((p, i) => ({ ...p, until: now + 30 * 60_000, work: { ...p.work, ...unsure(i), at: now - 40_000, due: now + 30 * 60_000 } })) });
}

function Switch() {
  const flow = useChatFlow();
  return (
    <div className="fixed right-4 bottom-24 z-50 rounded-xl border border-sem-border bg-sem-background p-3 shadow-lg" data-onecard-ctl="">
      <KitSegment label="群流" value={flow} onChange={(v) => appearance.set({ chatFlow: v === CHAT_FLOW_DEFAULT ? null : (v as ChatFlow) })} options={CHAT_FLOWS.map((k) => ({ value: k, label: k === "event" ? `改前 · ${CHAT_FLOW_TEXT[k]}` : `改后 · ${CHAT_FLOW_TEXT[k]}` }))} />
    </div>
  );
}

export default function OneCardHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  useEffect(() => {
    if (ready && params.get("sys") === "open") setTimeout(() => document.querySelectorAll<HTMLElement>("[data-one-card] [data-card-system-toggle]").forEach((b) => b.click()), 1500);
  }, [ready]);
  return ready ? (
    <div className="h-screen w-full bg-background">
      <Shell />
      {params.has("ctl") && <Switch />}
    </div>
  ) : null;
}
