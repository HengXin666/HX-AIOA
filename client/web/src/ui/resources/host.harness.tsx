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
import { appearance, HOST_LOOKS, type HostLook } from "../../core/appearance";
import { chats } from "../../core/chats";
import { link } from "../../core/link";
import { projects } from "../../core/projects";
import { MOCK_USERS } from "../../core/projects-mock";
import { overviewRoute } from "../../core/overview-mock";
import { resources } from "../../core/resources";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { Shell } from "../Shell";

// ?mock=host (#416 #14): 整个外壳打开主机详情页 #/res/hosts/<探针名>; &state=online (默认, 有走势) | offline (最后快照) | empty (早期探针, 在线但还没有指标)
// | hot (db-main: 磁盘 ~96%, CPU 尖峰, 告警) | old (build-box: 可更新的旧版探针); &focus=cpu|mem|disk|temp 打开时定位那张走势
// 在线且有读数的主机都灌 24 小时一分钟一点的历史 (同探针 watch 时 history:true 推来的 1440 点), 最后一点等于卡片快照
// &page=list 打开主机墙 #/res/hosts (#34257: 在线 / 离线 / 旧版探针 / 磁盘高占用 / 早期探针各一台)
// &look=rows|card|table 只在这次截图换主机墙排法 (不给按默认 rows, 盖掉本机存的外观); &theme=light 看浅色 (ui/dev/harness)
// 底部 host.detail 插槽挂一个示例插件; 插槽按构建号放行, dev 下用 GITHUB_RUN_NUMBER=999 起 vite 才画
const params = new URLSearchParams(location.search);
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const GIB = 1024 ** 3;
const NOW = Date.now();
const HOUR = 3_600_000;
const STEP_MS = 60_000;
const POINTS = 1_440;
const SUBJECT: Record<string, string> = { online: "hx-cloud", offline: "nas-home", empty: "edge-01", hot: "db-main", old: "build-box" };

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
  {
    subject: "db-main",
    online: true,
    seen: NOW,
    avail: 99.9,
    beats: beats(false),
    beatsAt: NOW,
    info: { hostname: "db-main", ip: "10.0.0.31", os: "Rocky 9", arch: "x64", cores: 16, memTotal: 64 * GIB, diskTotal: 1024 * GIB, bootAt: NOW - 88 * 24 * HOUR, shell: true, pv: PROBE_VERSION },
    last: { ts: NOW, values: { [FIELD_CPU]: 91.5, [FIELD_MEM]: 74.3, [FIELD_DISK]: 96.8, [FIELD_LOAD]: 14.2, [FIELD_RX]: 5120, [FIELD_TX]: 2300, [FIELD_TEMP]: 71 } },
  },
  {
    subject: "build-box",
    online: true,
    seen: NOW,
    avail: 97.1,
    beats: beats(false),
    beatsAt: NOW,
    info: { hostname: "build-box", ip: "10.0.0.40", os: "Arch Linux", arch: "x64", cores: 12, memTotal: 32 * GIB, diskTotal: 512 * GIB, bootAt: NOW - 3 * HOUR, shell: true, pv: PROBE_VERSION - 5 },
    last: { ts: NOW, values: { [FIELD_CPU]: 12.1, [FIELD_MEM]: 41.8, [FIELD_DISK]: 52.2, [FIELD_LOAD]: 1.3, [FIELD_RX]: 42, [FIELD_TX]: 18, [FIELD_TEMP]: 48 } },
  },
  {
    subject: "old-vps",
    online: true,
    seen: NOW,
    info: { hostname: "old-vps", ip: "203.0.113.9", os: "CentOS 7", arch: "x64", cores: 1, memTotal: 1 * GIB, diskTotal: 25 * GIB },
    last: { ts: NOW, values: { [FIELD_CPU]: 3.3, [FIELD_MEM]: 63, [FIELD_DISK]: 71 } },
  },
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

// 24 小时曲线: 基线 + 一天一个周期的起伏 + 抖动 + 尖峰; 最后 ramp 个点平滑收到卡片快照的值 (墙上与详情对得上)
type Spike = [at: number, width: number, height: number];
type Curve = { base: number; amp: number; noise: number; ramp: number; spikes?: Spike[]; trend?: number; max?: number };
const noise = (i: number, seed: number) => {
  const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
};
function curve(c: Curve, target: number, seed: number): number[] {
  const raw = Array.from({ length: POINTS }, (_, i) => {
    const day = c.amp * Math.sin((2 * Math.PI * i) / POINTS - Math.PI / 2);
    const spike = (c.spikes ?? []).reduce((acc, [at, w, hgt]) => acc + hgt * Math.exp(-(((i - at) / w) ** 2)), 0);
    return c.base + (c.trend ?? 0) * (i / POINTS) + day + c.noise * (noise(i, seed) + 0.5 * noise(i * 3, seed + 1)) + spike;
  });
  const gap = target - raw[POINTS - 1]!;
  return raw.map((v, i) => Math.min(c.max ?? Infinity, Math.max(0, v + gap * Math.max(0, 1 - (POINTS - 1 - i) / c.ramp))));
}
const CURVES: Record<string, Partial<Record<string, Curve>>> = {
  "db-main": {
    [FIELD_CPU]: { base: 40, amp: 10, noise: 9, ramp: 9, spikes: [[290, 10, 44], [612, 7, 40], [905, 14, 47], [1185, 9, 42]], max: 100 },
    [FIELD_MEM]: { base: 71, amp: 2.5, noise: 1.4, ramp: 120, max: 100 },
    [FIELD_DISK]: { base: 93.9, amp: 0, noise: 0.06, ramp: 30, trend: 2.8, max: 100 },
    [FIELD_RX]: { base: 3400, amp: 1500, noise: 900, ramp: 20 },
    [FIELD_TX]: { base: 1500, amp: 600, noise: 420, ramp: 20 },
  },
  "build-box": {
    [FIELD_CPU]: { base: 14, amp: 6, noise: 5, ramp: 20, spikes: [[420, 25, 62], [780, 30, 70], [1100, 20, 55]], max: 100 },
    [FIELD_MEM]: { base: 38, amp: 4, noise: 2, ramp: 60, spikes: [[420, 25, 22], [780, 30, 26], [1100, 20, 20]], max: 100 },
    [FIELD_DISK]: { base: 49.5, amp: 0, noise: 0.08, ramp: 30, trend: 2.6, max: 100 },
    [FIELD_RX]: { base: 60, amp: 30, noise: 40, ramp: 20, spikes: [[420, 6, 4000], [780, 6, 5200]] },
    [FIELD_TX]: { base: 20, amp: 10, noise: 12, ramp: 20 },
  },
};
const fallback = (t: number, f: string): Curve =>
  f === FIELD_DISK ? { base: t - 0.6, amp: 0, noise: 0.05, ramp: 30, trend: 0.6, max: 100 } : { base: t * 0.9, amp: t * 0.25, noise: t * 0.2, ramp: 60, spikes: [[880, 9, t * 0.9]], max: f === FIELD_RX || f === FIELD_TX ? undefined : 100 };

/** 一台在线主机的 24 小时历史: CPU / 内存 / 磁盘 / 网速按曲线, 负载与温度跟着 CPU 走; 卡片没有的字段不造 */
function seed(h: HostCard): void {
  const last = h.last?.values ?? {};
  const cols: Record<string, number[]> = {};
  const fields = [FIELD_CPU, FIELD_MEM, FIELD_DISK, FIELD_RX, FIELD_TX];
  fields.forEach((f, k) => {
    const t = last[f] ?? (h.subject !== "hx-cloud" ? undefined : f === FIELD_RX ? 380 : f === FIELD_TX ? 96 : undefined);
    if (t !== undefined) cols[f] = curve(CURVES[h.subject]?.[f] ?? fallback(t, f), t, k + h.subject.length);
  });
  const cpu = cols[FIELD_CPU];
  if (!cpu) return;
  const cores = h.info.cores ?? 1;
  const lastLoad = last[FIELD_LOAD] ?? (cpu.at(-1)! / 100) * cores;
  cols[FIELD_LOAD] = cpu.map((c, i) => Math.max(0, (c / 100) * cores * 0.95 + 0.15 * noise(i, 9)));
  cols[FIELD_LOAD] = cols[FIELD_LOAD].map((v, i, a) => v + (lastLoad - a.at(-1)!) * Math.max(0, 1 - (POINTS - 1 - i) / 9));
  const temp = last[FIELD_TEMP] ?? (h.subject === "hx-cloud" ? 54 : undefined);
  if (temp !== undefined) {
    const t = cpu.map((c, i) => 46 + c * 0.24 + 1.2 * noise(i, 5));
    cols[FIELD_TEMP] = t.map((v, i) => v + (temp - t.at(-1)!) * Math.max(0, 1 - (POINTS - 1 - i) / 9));
  }
  const end = h.last?.ts ?? NOW;
  const pts = Array.from({ length: POINTS }, (_, i) => ({
    ts: end - (POINTS - 1 - i) * STEP_MS,
    values: Object.fromEntries(Object.entries(cols).map(([f, col]) => [f, Number(col[i]!.toFixed(2))])),
  }));
  resources.buffer(h.subject).push(pts, true);
}

mockApi(MOCK_USERS[0]!, (path, init) => {
  if (path.startsWith(AVATAR_BASE)) return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path === PATH_SETTINGS) return { settings: {} };
  if (path.includes("/plugin-slot/")) return { slot: SLOT_ITEM.slot, items: [SLOT_ITEM] };
  if (path.includes("/plugin-view/")) return SLOT_VIEW;
  if (init?.method === "PUT" || init?.method === "PATCH" || init?.method === "POST") return {};
  // 资源子项是插件 res.nav 挂载 (#1359): 主机页要有 hengxin666.hosts 的挂载才画
  if (path.includes("/plugin-contrib/")) return overviewRoute(path);
  return undefined;
});

const LOOK = params.get("look");

async function boot(): Promise<void> {
  appearance.set({ hosts: HOST_LOOKS.includes(LOOK as HostLook) ? (LOOK as HostLook) : null });
  await mockSignIn();
  chats.attach();
  projects.attach();
  resources.attach();
  await projects.reload().catch(() => undefined);
  link.frames.emit({ t: "hosts", hosts: HOSTS });
  link.frames.emit({ t: "probes", subjects: HOSTS.filter((h) => h.online).map((h) => h.subject) });
  for (const h of HOSTS) if (h.online && h.last) seed(h);
  const focus = params.get("focus");
  location.hash = params.get("page") === "list" ? "#/res/hosts" : `#/res/hosts/${SUBJECT[params.get("state") ?? "online"] ?? "hx-cloud"}${focus ? `/${focus}` : ""}`;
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
