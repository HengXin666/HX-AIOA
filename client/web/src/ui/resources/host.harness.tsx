import {
  FIELD_CPU,
  FIELD_DISK,
  FIELD_LOAD,
  FIELD_MEM,
  FIELD_RX,
  FIELD_TEMP,
  FIELD_TX,
  PATH_AVATAR,
  PATH_SETTINGS,
  PROBE_VERSION,
  VIEW_VERSION,
  type HostCard,
  type PluginView,
  type SlotItem,
} from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { chats } from "../../core/chats";
import { link } from "../../core/link";
import { projects } from "../../core/projects";
import { MOCK_USERS } from "../../core/projects-mock";
import { resources } from "../../core/resources";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { Shell } from "../Shell";

// ?mock=host (#416 #14): 整个外壳打开主机详情页 #/res/hosts/<探针名>; &state=online (默认, 有走势) | offline (最后快照) | empty (早期探针, 在线但还没有指标)
// 底部 host.detail 插槽挂一个示例插件; 插槽按构建号放行, dev 下用 GITHUB_RUN_NUMBER=999 起 vite 才画
const params = new URLSearchParams(location.search);
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const GIB = 1024 ** 3;
const NOW = Date.now();
const HOUR = 3_600_000;
const STEP_MS = 5_000;
const POINTS = 72;
const SUBJECT: Record<string, string> = { online: "hx-cloud", offline: "nas-home", empty: "edge-01" };

// 24 小时心跳: 60 格, 中间有一段延迟与一次失联
const beats = (bad: boolean) => Array.from({ length: 60 }, (_, i) => (bad && i > 40 ? "n" : i === 17 ? "r" : i >= 30 && i < 33 ? "y" : "g")).join("");
const HOSTS: HostCard[] = [
  {
    subject: "hx-cloud",
    online: true,
    seen: NOW,
    auto: true,
    avail: 98.6,
    beats: beats(false),
    beatsAt: NOW,
    info: {
      hostname: "hx-cloud",
      ip: "10.0.0.12",
      os: "Ubuntu 24.04",
      arch: "x64",
      cores: 8,
      memTotal: 16 * GIB,
      diskTotal: 200 * GIB,
      bootAt: NOW - (12 * 24 + 5) * HOUR,
      shell: true,
      pv: PROBE_VERSION,
    },
    last: { ts: NOW, values: { [FIELD_CPU]: 23.4, [FIELD_MEM]: 61.2, [FIELD_DISK]: 83.5 } },
  },
  {
    subject: "nas-home",
    online: false,
    seen: NOW - 3 * HOUR,
    avail: 91.2,
    beats: beats(true),
    beatsAt: NOW - 3 * HOUR,
    info: {
      hostname: "nas-home",
      ip: "192.168.1.20",
      os: "Debian 12",
      arch: "arm64",
      cores: 4,
      memTotal: 8 * GIB,
      diskTotal: 4096 * GIB,
      bootAt: NOW - 40 * 24 * HOUR,
      shell: true,
      pv: PROBE_VERSION - 2,
    },
    last: { ts: NOW - 3 * HOUR, values: { [FIELD_CPU]: 4.2, [FIELD_MEM]: 38, [FIELD_DISK]: 92.4, [FIELD_RX]: 12.5, [FIELD_TX]: 3.1 } },
  },
  { subject: "edge-01", online: true, seen: NOW, info: { hostname: "edge-01", os: "Alpine 3.20", arch: "x64", cores: 2, shell: false } },
];

const SLOT_VIEW: PluginView = {
  v: VIEW_VERSION,
  nodes: [
    {
      t: "kv",
      items: [
        { label: "硬盘 SMART", value: "正常", tone: "success" },
        { label: "上次备份", value: "今天 03:00" },
        { label: "备份大小", value: "12.4 GB" },
      ],
    },
  ],
};
const SLOT_ITEM: SlotItem = {
  id: "demo.backup.host",
  slot: "host.detail",
  view: "host",
  title: "备份 (示例插件)",
  summary: "插件经 host.detail 插槽挂在这里",
  plugin: "demo.backup",
  view$: SLOT_VIEW,
};

// 白天高晚上低再加点抖动的 CPU, 内存缓慢爬升
function seed(subject: string): void {
  const pts = Array.from({ length: POINTS }, (_, i) => {
    const cpu = 22 + 14 * Math.sin(i / 7) + (i % 5) * 2.5 + (i > 50 && i < 56 ? 40 : 0);
    return {
      ts: NOW - (POINTS - i) * STEP_MS,
      values: {
        [FIELD_CPU]: cpu,
        [FIELD_MEM]: 55 + i * 0.09,
        [FIELD_DISK]: 83.5,
        [FIELD_LOAD]: cpu / 25,
        [FIELD_RX]: 380 + 120 * Math.sin(i / 4),
        [FIELD_TX]: 96 + (i % 7) * 11,
        [FIELD_TEMP]: 52 + cpu / 10,
      },
    };
  });
  resources.buffer(subject).push(pts, true);
}

mockApi(MOCK_USERS[0]!, (path, init) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path.includes("/plugin-slot/")) return { slot: SLOT_ITEM.slot, items: [SLOT_ITEM] };
  if (path.includes("/plugin-view/")) return SLOT_VIEW;
  if (init?.method === "PUT" || init?.method === "PATCH" || init?.method === "POST") return {};
  return undefined;
});

async function boot(): Promise<void> {
  await mockSignIn();
  chats.attach();
  projects.attach();
  resources.attach();
  await projects.reload().catch(() => undefined);
  link.frames.emit({ t: "hosts", hosts: HOSTS });
  link.frames.emit({ t: "probes", subjects: HOSTS.filter((h) => h.online).map((h) => h.subject) });
  seed("hx-cloud");
  location.hash = `#/res/hosts/${SUBJECT[params.get("state") ?? "online"] ?? "hx-cloud"}`;
}

export default function HostHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void boot().then(() => setReady(true)), []);
  return ready ? (
    <div className="h-screen w-full bg-background">
      <Shell />
    </div>
  ) : null;
}
