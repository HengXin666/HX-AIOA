import {
  FIELD_CPU,
  FIELD_DISK,
  FIELD_MEM,
  FIELD_RX,
  FIELD_TEMP,
  FIELD_TX,
  MOUNTS_POINT,
  GITHUB_PLUGIN,
  GITHUB_TODAY_MOUNT,
  PATH_CF_USAGE,
  VIEW_VERSION,
  type HostCard,
  type PluginView,
  type SlotItem,
} from "@hx-aioa/protocol";
import GH_PAGE_FX from "../../../../protocol/fixtures/plugin-view/github-page.json";

// 总览件 (设备, GitHub 今天, CF, 插件卡片) 的假数据: 铃铛与外壳截图 harness 共用 (#582); GitHub 今天是 github 插件的 overview.card (#1361), 界面取服务端单测出的样例
const NOW = Date.now();
const DAY = 86_400_000;
const GIB = 1024 ** 3;
const PINNED_KEY = "aioa.overview.cards";

const host = (subject: string, cpu: number, mem: number, disk: number, temp: number): HostCard => ({
  subject,
  online: true,
  seen: NOW,
  avail: 99.6,
  beats: "g".repeat(24),
  info: { hostname: subject, os: "Debian 12", arch: "x64", cores: 4, memTotal: 8 * GIB, diskTotal: 512 * GIB },
  last: { ts: NOW, values: { [FIELD_CPU]: cpu, [FIELD_MEM]: mem, [FIELD_DISK]: disk, [FIELD_TEMP]: temp, [FIELD_RX]: 420, [FIELD_TX]: 96 } },
});
export const MOCK_HOSTS = [host("nas-01", 36, 62, 71, 52), host("vps-1", 8, 41, 93, 41)];

const CARD_VIEW: PluginView = {
  v: VIEW_VERSION,
  nodes: [
    {
      t: "kv",
      items: [
        { label: "上次备份", value: "今天 03:00" },
        { label: "备份大小", value: "12.4 GB" },
        { label: "硬盘 SMART", value: "正常", tone: "success" },
      ],
    },
  ],
};
const CARD: SlotItem = { id: "demo.backup.card", slot: "overview.card", view: "card", title: "备份 (示例插件)", plugin: "demo.backup", view$: CARD_VIEW };

/** 勾选示例插件卡片 (总览插件卡片的勾选记在本机)。 */
export const pinMockCard = (): void => localStorage.setItem(PINNED_KEY, JSON.stringify([CARD.id]));

const TODAY: SlotItem = { id: GITHUB_TODAY_MOUNT, slot: "overview.card", view: GITHUB_TODAY_MOUNT, title: "GitHub 今天", icon: "github", plugin: GITHUB_PLUGIN, view$: GH_PAGE_FX.today as PluginView };

/** 总览件用到的接口; 别的返回 undefined 交给调用方。 */
// 资源子项 (#1359): 主机, GitHub, 网盘三个插件清单里的 res.nav 挂载
const RES_MOUNTS = [
  ["hengxin666.hosts", "hosts", "res.hosts", "主机", 10],
  ["hengxin666.github", "nav", "res.gh", "GitHub", 30],
  ["hengxin666.drive", "drive", "res.drive", "网盘", 40],
  ["hengxin666.hosts", "term", "res.term", "终端", 50],
  ["hengxin666.hosts", "docker", "res.docker", "Docker", 60],
].map(([plugin, id, host, title, order]) => ({ id: `${plugin}.${id}`, slot: "res.nav", host, title, order, plugin }));

export function overviewRoute(path: string, only?: string | null): unknown {
  if (path.endsWith(PATH_CF_USAGE))
    return {
      configured: true,
      at: NOW - 6 * 60_000,
      items: [
        { key: "req", label: "Workers 请求", used: 41_000, limit: 100_000, unit: "次" },
        { key: "dow", label: "DO 写入", used: 63_000, limit: 100_000, unit: "行" },
        { key: "kvr", label: "KV 读", used: 12_000, limit: 100_000, unit: "次" },
      ],
    };
  if (path.endsWith(`/plugin-contrib/${MOUNTS_POINT}`)) return { items: [{ ...CARD, view$: undefined }, { ...TODAY, view$: undefined }, ...RES_MOUNTS] };
  // 铃铛按 only 只要 GitHub 今天, 总览插件卡片只要勾选的示例卡
  if (path.includes("/plugin-slot/overview.card")) return { slot: CARD.slot, items: only === GITHUB_TODAY_MOUNT ? [TODAY] : [CARD] };
  if (path.includes(`/plugin-view/${CARD.plugin}`)) return CARD_VIEW;
  if (path.includes(`/plugin-view/${GITHUB_PLUGIN}`)) return TODAY.view$;
  return undefined;
}
