import type { FeedItem, FeedTag } from "@hx-aioa/protocol";

// ?fdmock 原型 (#663) 的示例数据: 全部是示例, 只在 vite dev 用
export const NOW = Date.now();
export const MIN = 60_000;
export const DAY = 86_400_000;
export const SAMPLE = "示例";

export const FD_TAGS: FeedTag[] = [
  { id: "price", label: "价格", desc: "盯价商品的走势与建议" },
  { id: "oss", label: "开源", desc: "可以拿来用的开源项目" },
  { id: "care", label: "关照", desc: "按主人近况主动推的" },
  { id: "deal", label: "福利", desc: "能直接领到或省到钱的" },
  { id: "digest", label: "周报", desc: "父 Agent 汇总子信息流" },
  { id: "news", label: "资讯", desc: "只用来了解的消息" },
];

export const KEY_DDR5 = "price:ddr5-32g";
export const KEY_SSD = "price:sn850x-2t";
export const KEY_GPU = "price:rtx5070ti";
export const KEY_GLANCE = "oss:glanceapp/glance";
export const KEY_CARE = "care:flu-week50";
export const KEY_DIGEST = "digest:w50";

const PRICE_DAYS = 90;
const START = 899;
const LOW_DAY = 18;
const LOW = 860;
const RISE_FROM = 26;
const PEAK_DAY = 62;
const PEAK = 1241;
const LAST = 980;
const WOBBLE = 12;

// 90 天日价: 先平, 后涨到高点, 再回落; 抖动用 sin 固定下来, 每次截图一样
function ddr5(): number[] {
  return Array.from({ length: PRICE_DAYS }, (_, d) => {
    if (d === LOW_DAY) return LOW;
    if (d === PEAK_DAY) return PEAK;
    if (d < RISE_FROM) return Math.round(START + Math.sin(d * 1.7) * WOBBLE);
    if (d <= PEAK_DAY) {
      const t = (d - RISE_FROM) / (PEAK_DAY - RISE_FROM);
      return Math.round(START + (PEAK - START) * t * t + Math.sin(d) * WOBBLE * t);
    }
    const t = (d - PEAK_DAY) / (PRICE_DAYS - 1 - PEAK_DAY);
    return d === PRICE_DAYS - 1 ? LAST : Math.round(PEAK - (PEAK - LAST) * Math.sqrt(t) + Math.sin(d * 2.3) * WOBBLE);
  });
}

export type PriceSeries = { key: string; name: string; values: number[] };

const dayLabel = (i: number, n: number) => {
  const t = new Date(NOW - (n - 1 - i) * DAY);
  return `${t.getMonth() + 1}-${t.getDate()}`;
};
export const dayOf = (s: PriceSeries, i: number) => dayLabel(i, s.values.length);

export const PRICES: Record<string, PriceSeries> = {
  [KEY_DDR5]: { key: KEY_DDR5, name: "DDR5 32G (16G×2) 6000 内存", values: ddr5() },
  [KEY_SSD]: { key: KEY_SSD, name: "西数 SN850X 2T", values: Array.from({ length: PRICE_DAYS }, (_, d) => Math.round(1099 - d * 2.2 + Math.sin(d) * 9)) },
  [KEY_GPU]: { key: KEY_GPU, name: "RTX 5070 Ti 16G", values: Array.from({ length: PRICE_DAYS }, (_, d) => Math.round(6299 + Math.sin(d / 9) * 45 + Math.sin(d * 1.3) * 18)) },
};

export type PriceVerdict = { cur: number; low: number; lowAt: string; peak: number; peakAt: string; start: number; rise: number; fall: number; aboveLow: number; advice: "等" | "买" | "观望" };

// 判断由数据算出: 起点到近期高点的涨幅, 高点到现在的回落, 现在比 90 天低点高多少
export function verdictOf(s: PriceSeries): PriceVerdict {
  const v = s.values;
  const cur = v[v.length - 1]!;
  const low = Math.min(...v);
  const peak = Math.max(...v.slice(v.length / 2));
  const start = v[0]!;
  const aboveLow = cur / low - 1;
  return {
    cur,
    low,
    lowAt: dayOf(s, v.indexOf(low)),
    peak,
    peakAt: dayOf(s, v.lastIndexOf(peak)),
    start,
    rise: peak / start - 1,
    fall: 1 - cur / peak,
    aboveLow,
    advice: aboveLow > 0.1 ? "等" : aboveLow > 0.03 ? "观望" : "买",
  };
}

export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const yuan = (x: number) => `¥${x.toLocaleString("zh-CN")}`;

export const GLANCE_IMG = "https://raw.githubusercontent.com/glanceapp/glance/main/docs/images/readme-main-image.png";
export const GH = "https://github.com/";

type Ev = { seq: number; source: string; items: FeedItem[]; ago: number };

export function messagesOf(channel: string, evs: Ev[]) {
  return evs.map((e) => ({
    id: `fd${e.seq}`,
    seq: e.seq,
    ts: NOW - e.ago * MIN,
    kind: "event",
    channel,
    priority: "happening",
    source: { id: `agent:${e.source}`, name: e.source },
    data: { title: e.items[0]?.title ?? "", severity: "info", feed: { source: e.source, items: e.items } },
  }));
}

const JD = { label: "京东 自营 (示例)", url: "https://www.jd.com/" };
const MMB = { label: "慢慢买 历史价", url: "https://www.manmanbuy.com/" };

export const PRICE_ITEMS: FeedItem[] = [
  { id: KEY_DDR5, title: "DDR5 32G (16G×2) 6000 内存: 回落中, 先别买", kind: "price", site: "jd.com", status: "go", summary: "90 天走势: 9 月平稳, 10 月起随颗粒涨价一路涨到高点, 11 月下旬开始回落。", links: [JD, MMB] },
  { id: KEY_SSD, title: "西数 SN850X 2T 到目标价", kind: "price", site: "jd.com", status: "ok", summary: "跌破你设的 ¥900, 90 天新低。", todo: "到价了, 需要就下单", links: [JD] },
  { id: KEY_GPU, title: "RTX 5070 Ti 16G 本周持平", kind: "price", site: "jd.com", summary: "近 90 天在 ¥6,239 到 ¥6,359 之间来回, 没有明显方向。", links: [JD] },
];

export const OSS_ITEMS: FeedItem[] = [
  {
    id: KEY_GLANCE,
    title: "Glance: 把 RSS, Reddit, HN, 行情放进一页的自托管看板",
    kind: "oss",
    site: "github.com",
    url: `${GH}glanceapp/glance`,
    summary: "Go 单文件, YAML 配置, 内存占用低; 和你的信息流方向相近, 值得看看它缺什么。",
    likes: 38619,
    links: [{ label: "GitHub", url: `${GH}glanceapp/glance` }],
  },
  { id: "oss:linuxdo-1", title: "一个把 B 站收藏夹导出成 Markdown 的脚本", kind: "oss", site: "linux.do", summary: "Python, 支持增量导出。", likes: 86, replies: 23, links: [{ label: "原帖", url: "https://linux.do/" }] },
];

export const CARE_ITEMS: FeedItem[] = [
  {
    id: KEY_CARE,
    title: "流感进入高发期: 感冒没好透的话, 这周注意 3 件事",
    kind: "care",
    site: "chinacdc.cn",
    status: "ok",
    until: "12-20",
    summary: "全国流感阳性率连续 3 周上升, 本地这周降温 8°C; 附门诊报销与什么时候该去医院的要点。",
    links: [{ label: "中国疾控中心 流感监测", url: "https://ivdc.chinacdc.cn/cnic/" }],
  },
  { id: "news:1", title: "Cloudflare Workers 免费额度调整说明", kind: "news", site: "cloudflare.com", summary: "Durable Objects SQLite 计费细则更新。", links: [{ label: "公告", url: "https://blog.cloudflare.com/" }] },
];

export const DIGEST_ITEMS: FeedItem[] = [
  {
    id: KEY_DIGEST,
    title: "本周汇总: 3 个子信息流收到 126 条, 值得看 9 条",
    kind: "digest",
    status: "ok",
    summary: "价格整体在回落, linux.do 福利帖变少, GitHub 关注的项目里 2 个发了大版本。",
    links: [{ label: "子信息流", url: "#/chat" }],
  },
];

export const SENDER_ITEM: FeedItem = {
  id: "sender:sample",
  title: "【限时】某云 4 核 8G 首年 99 元, 新用户可叠加满减券, 学生认证再打 9 折, 名额有限先到先得",
  kind: "deal",
  site: "linux.do",
  status: "go",
  until: "12-31",
  summary:
    "活动入口在控制台右上角的 '新人专区', 需要实名; 叠加规则: 先领 30 元满减券, 再选 '学生专享' 套餐, 结算页会自动抵扣。续费价格是首年的 6 倍, 不打算长期用的话记得关自动续费。实测 3 小时内开通, 线路是 BGP, 晚高峰延迟 40 毫秒左右, 适合放个人博客和探针, 不适合跑重负载。",
  todo: "先领券再下单",
  heat: 12800,
  likes: 320,
  replies: 96,
  links: [
    { label: "原帖", url: "https://linux.do/" },
    { label: "活动页", url: "https://linux.do/" },
  ],
};
