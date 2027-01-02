import { LEDGER_ROOM_TITLE, applyBindingEvent, bindingLedger, ledgerItems, ledgerKey, ledgerRoomOf, type Binding, type BindingLedger, type BindingStage, type LedgerRow, type VcsOpen } from "@hx-aioa/protocol";

// 全局盘面的样例 (#2622): 截图入口 ?mock=ledger 用; 前七行是 #2617 leader 真派出去的 W1 到 W7 (hxoa 派活, 登记在主人的虚拟群),
// 后两行是群里派的老活: #2249 主人已通过, #2169 合入没部署被打回
const REPO = "https://github.com/HengXin666/HX-AIOA";
const OWNER = "u_owner";
const NAME = "Heng_Xin";
const GROUP = "100008";
const GROUP_TITLE = "需求开发总群";
const MIN = 60_000;
const W6_SHOT = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/519eb993d68fc858d6b0fa0f09d693982b85f89c/HengXin666/HX-AIOA/2027-01/bb646ebc-before-dark.png";
type Seed = { text: string; agents: string[]; issues: number[]; stage: BindingStage; ago: number; entry?: string; shots?: string[] };
const DISPATCHED: Seed[] = [
  { text: "插件界面局部更新, 数据变了只重绘变化的节点", agents: ["cloud-Hark-W1"], issues: [2623], stage: "started", ago: 6 },
  { text: "插件自带前端 (#2351 宿主 + 切点)", agents: [], issues: [], stage: "dispatched", ago: 14 },
  { text: "番剧记录页按 Animeko 级重做, 海报统一尺寸", agents: [], issues: [], stage: "dispatched", ago: 14 },
  { text: "代码评审插件页重做: 指标行, 仓库卡对齐, 时间线与收敛柱图", agents: ["cloud-wx"], issues: [2621], stage: "started", ago: 8 },
  { text: "清理无人认领的 issue / PR 与群里开着的议题", agents: ["cloud-Hark-W5"], issues: [2620], stage: "started", ago: 9 },
  { text: "全局盘面: 看 leader 派了谁, 在做什么, 落实没有", agents: ["cloud-V2"], issues: [2622], stage: "pr", ago: 2, entry: "#/overview/ledger", shots: [W6_SHOT] },
  { text: "文档体检: 对照主线核 AGENTS/docs/skills, 加可重跑的体检脚本", agents: ["cloud-pxy"], issues: [2619], stage: "started", ago: 10 },
];
const OPEN: VcsOpen = { known: true, issues: [2619, 2620, 2621, 2622, 2623], prs: [] };

function registered(now: number): Binding[] {
  const room = ledgerRoomOf(OWNER);
  const said = now - 15 * MIN;
  return DISPATCHED.map((x, i) => {
    const key = { room, seq: said + i };
    const reg = applyBindingEvent(undefined, key, { kind: "register", text: x.text, name: NAME, agents: x.agents, issues: x.issues, prs: [], ...(x.entry ? { entry: x.entry } : {}), shots: x.shots ?? [], at: said });
    const at = now - x.ago * MIN;
    const started = x.stage === "dispatched" ? reg : applyBindingEvent(reg, key, { kind: "start", at });
    return { ...started, stage: x.stage, updatedAt: at };
  });
}

function older(now: number): (Binding & { text: string })[] {
  const key = (seq: number) => ({ room: GROUP, seq });
  const pr = (n: number, at: number) => ({ kind: "pr" as const, action: "merged" as const, pr: n, url: `${REPO}/pull/${n}`, at });
  let cf = applyBindingEvent(undefined, key(23801), { kind: "dispatch", agent: "Mmai", issue: 2249, at: now - 300 * MIN });
  cf = applyBindingEvent(cf, key(23801), pr(2251, now - 240 * MIN));
  cf = applyBindingEvent(cf, key(23801), { kind: "deploy", ref: `${REPO}/actions/runs/9001`, at: now - 230 * MIN });
  cf = applyBindingEvent(cf, key(23801), { kind: "review", verdict: "pass", by: OWNER, at: now - 180 * MIN });
  let bind = applyBindingEvent(undefined, key(23946), { kind: "dispatch", agent: "Hark", issue: 2169, at: now - 200 * MIN });
  bind = applyBindingEvent(bind, key(23946), pr(2180, now - 90 * MIN));
  bind = applyBindingEvent(bind, key(23946), { kind: "review", verdict: "reject", note: "合入了但没部署, 线上没看到实测", by: OWNER, at: now - 60 * MIN });
  return [
    { ...bind, text: "原话绑定接上部署与实测证据" },
    { ...cf, text: "CF DO 时长压到 10% 以下" },
  ];
}

export function sampleLedger(now: number): BindingLedger {
  const own = registered(now);
  const old = older(now);
  const all: Binding[] = [...own, ...old.map(({ text: _t, ...b }) => b)];
  const judged = bindingLedger({ bindings: all, open: OPEN });
  const fake = new Set(judged.fake);
  const extra = (b: Binding) => ({ ...ledgerItems(b, OPEN), fakeDone: fake.has(ledgerKey(b)) });
  const rows: LedgerRow[] = [
    ...own.map((b) => ({ ...b, roomTitle: LEDGER_ROOM_TITLE, ...extra(b) })),
    ...old.map(({ text, ...b }) => ({ ...b, roomTitle: GROUP_TITLE, said: { text, by: OWNER, name: NAME, ts: b.seq === 23946 ? now - 210 * MIN : now - 310 * MIN }, ...extra(b) })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
  return { rows, summary: judged.summary, known: true };
}
