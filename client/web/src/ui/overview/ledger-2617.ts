import {
  ledgerRoomTitle,
  applyBindingEvent,
  bindingLedger,
  ledgerItems,
  ledgerKey,
  ledgerRoomOf,
  type Binding,
  type BindingEvent,
  type BindingLedger,
  type HxoaDispatchState,
  type HxoaDispatchStep,
  type LedgerRow,
  type VcsOpen,
} from "@hx-aioa/protocol";

// 全局盘面的样例 (#2622): 截图入口 ?mock=ledger 用; 前八行是 #2617 leader 真派出去的 W1 到 W8, 由 hxoad 上报 (接入 hxoad-local, 记在主人的虚拟群),
// W8 是 leader 自己在 HX-Home 做完的, 主人通过后手动归档; 后两行是群里派的老活: #2249 合入部署且通过 (自动归档), #2169 合入没部署被打回
const REPO = "HengXin666/HX-AIOA";
const REPO_URL = `https://github.com/${REPO}`;
const OWNER = "u_owner";
const NAME = "Heng_Xin";
const CONN = "hxoad-local";
const GROUP = "100008";
const GROUP_TITLE = "需求开发总群";
const MIN = 60_000;
const SEQ_BASE = 2 ** 52;
const W6_SHOT = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/519eb993d68fc858d6b0fa0f09d693982b85f89c/HengXin666/HX-AIOA/2027-01/bb646ebc-before-dark.png";
type Seed = { id: string; title: string; text: string; agent: string; issue?: number; state: HxoaDispatchState; ago: number; step?: HxoaDispatchStep; note?: string; entry?: string; shots?: string[] };
const DISPATCHED: Seed[] = [
  { id: "w1", title: "W1 插件界面局部更新", text: "插件界面局部更新, 数据变了只重绘变化的节点, 切子页不闪骨架", agent: "cloud-Hark-W1", issue: 2623, state: "progress", ago: 6, step: { done: 2, total: 5 } },
  { id: "w2", title: "W2 插件自带 Web 前端", text: "插件自带 Web 前端宿主与切点, 番剧记录做第一个自带前端的插件", agent: "cloud-Hark-W2", issue: 2624, state: "connected", ago: 14 },
  { id: "w3", title: "W3 Kit 全局视觉规范", text: "Kit 全局视觉规范: 图片固定比例, 栅格与框对齐, 间距字号令牌", agent: "cloud-Hark-W3", issue: 2625, state: "progress", ago: 11, step: { done: 1, total: 4 } },
  { id: "w4", title: "W4 代码评审插件页重做", text: "代码评审插件页重做: 指标行, 仓库卡对齐, 时间线与收敛柱图", agent: "cloud-wx", issue: 2621, state: "replied", ago: 8 },
  { id: "w5", title: "W5 清理无人认领的 issue / PR", text: "清理无人认领的 issue / PR 与群里开着的议题", agent: "cloud-Hark-W5", issue: 2620, state: "stalled", ago: 1, note: "10 分钟没动, 等 gh 额度" },
  {
    id: "w6",
    title: "W6 全局盘面",
    text: "全局盘面: 看 leader 派了谁, 在做什么, 落实没有",
    agent: "cloud-V2",
    issue: 2622,
    state: "progress",
    ago: 2,
    step: { done: 6, total: 9, title: "派活上报与归档" },
    entry: "#/overview/ledger",
    shots: [W6_SHOT],
  },
  { id: "w7", title: "W7 文档体检", text: "文档体检: 对照主线核 AGENTS/docs/skills, 加可重跑的体检脚本", agent: "cloud-pxy", issue: 2619, state: "reconnected", ago: 4, note: "换号后继续" },
  { id: "w8", title: "W8 登记主人规则", text: "登记主人规则: 主人骂过的规则写进 HX-Home owner-lessons", agent: "leader", state: "replied", ago: 40 },
];
const OPEN: VcsOpen = { known: true, issues: [2619, 2620, 2621, 2622, 2623, 2624, 2625], prs: [] };

function reported(now: number): Binding[] {
  const room = ledgerRoomOf(OWNER);
  return DISPATCHED.map((x, i) => {
    const key = { room, seq: SEQ_BASE + i + 1 };
    const said = now - Math.max(15, x.ago + 5) * MIN;
    const rep = (state: HxoaDispatchState, at: number, more: Partial<Seed> = {}): BindingEvent => ({ kind: "dispatch-report", conn: CONN, id: x.id, name: NAME, state, at, ...more });
    let b = applyBindingEvent(undefined, key, rep("sent", said, { text: x.text, title: x.title, agent: x.agent, ...(x.issue ? { issue: x.issue } : {}) }));
    if (x.entry || x.shots) b = applyBindingEvent(b, key, { kind: "evidence", ...(x.entry ? { entry: x.entry } : {}), shots: x.shots ?? [], at: now - (x.ago + 1) * MIN });
    b = applyBindingEvent(b, key, rep(x.state, now - x.ago * MIN, { ...(x.step ? { step: x.step } : {}), ...(x.note ? { note: x.note } : {}) }));
    if (x.id !== "w8") return b;
    b = applyBindingEvent(b, key, { kind: "review", verdict: "pass", by: OWNER, at: now - 30 * MIN });
    return applyBindingEvent(b, key, { kind: "archive", archived: true, at: now - 25 * MIN });
  });
}

function older(now: number): (Binding & { text: string })[] {
  const key = (seq: number) => ({ room: GROUP, seq });
  const pr = (n: number, at: number) => ({ kind: "pr" as const, action: "merged" as const, pr: n, url: `${REPO_URL}/pull/${n}`, at });
  let cf = applyBindingEvent(undefined, key(23801), { kind: "dispatch", agent: "Mmai", issue: 2249, at: now - 300 * MIN });
  cf = applyBindingEvent(cf, key(23801), pr(2251, now - 240 * MIN));
  cf = applyBindingEvent(cf, key(23801), { kind: "deploy", ref: `${REPO_URL}/actions/runs/9001`, at: now - 230 * MIN });
  cf = applyBindingEvent(cf, key(23801), { kind: "review", verdict: "pass", by: OWNER, at: now - 180 * MIN });
  let bind = applyBindingEvent(undefined, key(23946), { kind: "dispatch", agent: "Hark", issue: 2169, at: now - 200 * MIN });
  bind = applyBindingEvent(bind, key(23946), pr(2180, now - 90 * MIN));
  bind = applyBindingEvent(bind, key(23946), { kind: "review", verdict: "reject", note: "合入了但没部署, 线上没看到实测", by: OWNER, at: now - 60 * MIN });
  return [
    { ...bind, text: "原话绑定接上部署与实测证据" },
    { ...cf, text: "CF DO 时长压到 10% 以下" },
  ];
}

/** 全部样例行 (含归档的) 与没归档的计数; 归档的另数。 */
export function sampleLedger(now: number): BindingLedger {
  const own = reported(now);
  const old = older(now);
  const all: Binding[] = [...own, ...old.map(({ text: _t, ...b }) => b)];
  const live = all.filter((b) => !b.archived);
  const judged = bindingLedger({ bindings: live, open: OPEN });
  const fake = new Set(judged.fake);
  const extra = (b: Binding) => ({ ...ledgerItems(b, OPEN), fakeDone: fake.has(ledgerKey(b)) });
  const rows: LedgerRow[] = [
    ...own.map((b) => ({ ...b, roomTitle: ledgerRoomTitle(b), ...extra(b) })),
    ...old.map(({ text, ...b }) => ({ ...b, roomTitle: GROUP_TITLE, said: { text, by: OWNER, name: NAME, ts: b.seq === 23946 ? now - 210 * MIN : now - 310 * MIN }, ...extra(b) })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
  return { rows, summary: { ...judged.summary, archived: all.length - live.length }, known: true };
}
