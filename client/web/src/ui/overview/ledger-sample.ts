import { bindingLedger, ledgerItems, ledgerKey, type Binding, type BindingLedger, type BindingStage, type VcsOpen } from "@hx-aioa/protocol";

// 落实总账的样例 (#2259): 截图入口 ?mock=ledger 用, 每种进度与假完成各一两句
const REPO = "https://github.com/HengXin666/HX-AIOA";
type Seed = { text: string; stage: BindingStage; issues: number[]; prs: number[]; agents: string[]; topic?: string; ago: number };
const SEEDS: Seed[] = [
  { text: "能不能给一个地方, 让我看到所有的优化和进展啊? 你直接汇报。", stage: "pr", issues: [2259], prs: [2262], agents: ["Hark"], topic: "落实总账", ago: 5 },
  { text: "这些内容一有回结论和定论什么的, 就记得通知我。然后上线了, 你也通知一下", stage: "started", issues: [2260], prs: [], agents: ["Muse"], ago: 12 },
  { text: "群里面不是有一个代办的功能吗? 那些 AI 都不会主动去关联, 调用和更新", stage: "dispatched", issues: [2261], prs: [], agents: ["Hark"], ago: 30 },
  { text: "原话绑定接上部署与实测证据", stage: "merged", issues: [2169], prs: [2180], agents: ["Hark"], topic: "原话绑定", ago: 60 },
  { text: "CF DO 时长压到 10% 以下", stage: "verified", issues: [2249], prs: [2251], agents: ["Muse", "Hark"], ago: 180 },
  { text: "手机窄屏更新页吸顶筛选卡盖住树", stage: "deployed", issues: [2236], prs: [2237], agents: ["Hark"], ago: 300 },
];
const OPEN: VcsOpen = { known: true, issues: [2259, 2260, 2261], prs: [2262] };

export function sampleLedger(now: number): BindingLedger {
  const bindings: (Binding & { text: string; topicTitle?: string })[] = SEEDS.map((x, i) => {
    const at = now - x.ago * 60_000;
    const evidence: Binding["evidence"] = [
      ...x.prs.map((n) => ({ kind: "pr" as const, ref: `${REPO}/pull/${n}`, at })),
      ...(x.stage === "deployed" || x.stage === "verified" ? [{ kind: "deploy" as const, ref: `${REPO}/actions/runs/${9000 + i}`, at }] : []),
      ...(x.stage === "verified" ? [{ kind: "verify" as const, ref: "线上 DO 时长 41% -> 8%", at }] : []),
    ];
    return { room: "100008", seq: 24000 - i, issues: x.issues, prs: x.prs, agents: x.agents, stage: x.stage, evidence, updatedAt: at, text: x.text, ...(x.topic ? { topic: 23915 + i, topicTitle: x.topic } : {}) };
  });
  const judged = bindingLedger({ bindings, open: OPEN });
  const fake = new Set(judged.fake);
  const rows = bindings.map(({ text, ...b }, i) => ({
    ...b,
    roomTitle: "HX-AIOA 开发群",
    said: { text, by: "u_owner", name: "Heng_Xin", ts: b.updatedAt - (i + 1) * 600_000 },
    ...ledgerItems(b, OPEN),
    fakeDone: fake.has(ledgerKey(b)),
  }));
  return { rows, summary: judged.summary, known: true };
}
