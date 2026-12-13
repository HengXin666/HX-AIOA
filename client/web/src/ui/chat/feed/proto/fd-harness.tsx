import { useTheme } from "@hx/ui/theme";
import { Toaster } from "@hx/ui/ui/sonner";
import { useEffect, useState, type ReactNode } from "react";
import { refresh } from "../../../../core/auth";
import { chats } from "../../../../core/chats";
import { STORAGE_REFRESH } from "../../../../core/constants";
import type { FeedEntry } from "../../../../core/feed-items";
import FeedView, { type FeedExtra } from "../FeedView";
import { CareDetail, OssDetail, PriceDetail, PriceMini, priceOf } from "./FdDetails";
import { DigestDetail } from "./FdDigest";
import { SenderPreview } from "./FdSender";
import { CARE_ITEMS, DIGEST_ITEMS, FD_TAGS, KEY_CARE, KEY_DDR5, KEY_DIGEST, KEY_GLANCE, messagesOf, NOW, OSS_ITEMS, PRICE_ITEMS } from "./fd-mock";

// 只在 vite dev 且地址带 ?fdmock 时由 main.tsx 加载: 信息流原型 (#663), 真 FeedView 加示例条目, 截图给主人看效果; 生产包里剔除
// ?fdmock=price | oss | care | digest | sender 切换屏, 默认 price
const ME = { id: "u1", name: "hx", display: "HX", role: "owner" };
const SKIN = "ink";

type Screen = { channel: string; title: string; messages: ReturnType<typeof messagesOf>; extra: (e: FeedEntry) => FeedExtra | undefined };

const priceExtra = (e: FeedEntry): FeedExtra | undefined => {
  const s = priceOf(e.key);
  if (!s) return undefined;
  return e.key === KEY_DDR5
    ? { wide: true, node: <><PriceMini s={s} /><PriceDetail s={s} links={e.links} /></> }
    : { node: <PriceMini s={s} /> };
};
const only = (key: string, node: ReactNode) => (e: FeedEntry): FeedExtra | undefined => (e.key === key ? { wide: true, node } : undefined);

const SCREENS: Record<string, Screen> = {
  price: { channel: "fd-price", title: "价格盯梢", messages: messagesOf("fd-price", [{ seq: 3, source: "价格 Agent", items: PRICE_ITEMS, ago: 12 }]), extra: priceExtra },
  oss: { channel: "fd-oss", title: "开源雷达", messages: messagesOf("fd-oss", [{ seq: 4, source: "GitHub 雷达", items: OSS_ITEMS, ago: 35 }]), extra: only(KEY_GLANCE, <OssDetail />) },
  care: { channel: "fd-care", title: "日常关照", messages: messagesOf("fd-care", [{ seq: 5, source: "关照 Agent", items: CARE_ITEMS, ago: 50 }]), extra: only(KEY_CARE, <CareDetail />) },
  digest: { channel: "fd-digest", title: "每周汇总", messages: messagesOf("fd-digest", [{ seq: 6, source: "汇总 Agent", items: DIGEST_ITEMS, ago: 20 }]), extra: only(KEY_DIGEST, <DigestDetail />) },
};

const pick = new URLSearchParams(location.search).get("fdmock") || "price";
const screen = SCREENS[pick];

function route(path: string): unknown {
  if (path.endsWith("/auth/refresh")) return { access: "mock", refresh: "mock", expiresIn: 3600, session: "s", user: ME };
  if (path.endsWith("/chats"))
    return { chats: Object.values(SCREENS).map((s) => ({ channel: s.channel, title: s.title, members: 2, read: 999, updated: NOW, view: "feed", feedTags: FD_TAGS })) };
  if (path.includes("/messages")) {
    const ch = decodeURIComponent(path.split("/messages")[0]!.split("/").pop() ?? "");
    return { messages: Object.values(SCREENS).find((s) => s.channel === ch)?.messages ?? [], head: 9 };
  }
  return {};
}

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/")) return real(input, init);
  return Response.json(route(new URL(url, location.href).pathname));
};
localStorage.setItem(STORAGE_REFRESH, "mock");

export default function FdHarness() {
  const [ready, setReady] = useState(false);
  const { setMode, setAccent } = useTheme();
  useEffect(() => {
    setMode("dark");
    setAccent(SKIN);
    void refresh()
      .then(() => chats.loadChats())
      .then(() => setReady(true));
    // 只在进来时设一次: setMode / setAccent 每次渲染都是新函数
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="flex h-dvh w-full">
      <div className="min-w-0 flex-1">{pick === "sender" ? <SenderPreview /> : ready && screen && <FeedView channel={screen.channel} narrow={false} extra={screen.extra} />}</div>
      <Toaster />
    </div>
  );
}
