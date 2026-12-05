import {
  ALERT_FRESH_MS,
  alertKind,
  alertText,
  baseTitle,
  claimPush,
  countTitle,
  previewLine,
  type AlertInput,
} from "./page-alert-model";

// 页面开着时的新消息提醒 (#416) 自测: node --import tsx src/core/page-alert.check.ts (不进应用包)
let passed = 0;
function eq(got: unknown, want: unknown): void {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`失败: 得到 ${a}, 应为 ${b}`);
  passed++;
}
const NOW = 1_000_000;
const base: AlertInput = {
  channel: "g1",
  mine: false,
  deleted: false,
  alerts: true,
  mode: "default",
  mentioned: true,
  ts: NOW,
  now: NOW,
  open: "g2",
  front: true,
  system: true,
};
const k = (p: Partial<AlertInput>) => alertKind({ ...base, ...p });

// 前台: 别的会话 @ 我出横幅, 正在看的会话不提醒
eq(k({}), "banner");
eq(k({ open: "g1" }), "none");
eq(k({ open: null }), "banner");
// 后台: 开了系统通知才弹, 正在看的会话也弹 (人不在)
eq(k({ front: false }), "system");
eq(k({ front: false, open: "g1" }), "system");
eq(k({ front: false, system: false }), "none");
// 规则: 不该提醒的 (默认模式下没 @ 我的群消息), 自己发的, 撤回的, 补拉的旧消息都不提醒
eq(k({ alerts: false }), "none");
eq(k({ mine: true }), "none");
eq(k({ deleted: true }), "none");
eq(k({ ts: NOW - ALERT_FRESH_MS - 1 }), "none");
eq(k({ ts: NOW - ALERT_FRESH_MS }), "banner");
// 免打扰: 只有 @ 我; 告警类来源 alerts 恒真时也要守住
eq(k({ mode: "mute", mentioned: false }), "none");
eq(k({ mode: "mute", mentioned: true }), "banner");
eq(k({ mode: "all", mentioned: false }), "banner");

// 标题 (n)
eq(countTitle("HX-AIOA", 3), "(3) HX-AIOA");
eq(countTitle("(3) HX-AIOA", 5), "(5) HX-AIOA");
eq(countTitle("(5) HX-AIOA", 0), "HX-AIOA");
eq(baseTitle("(12)HX"), "HX");

// 正文
eq(previewLine("\n  \n第一行\n第二行"), "第一行");
eq(previewLine("字".repeat(90)), "字".repeat(80) + "…");
eq(alertText("开发组", "小明", "@我 看下 PR", false), {
  title: "开发组",
  body: "小明: @我 看下 PR",
});
eq(alertText("小明", "小明", "在吗", true), {
  title: "小明",
  body: "在吗",
});
eq(alertText("CI", "CI", "构建失败", false), {
  title: "CI",
  body: "构建失败",
});

// SW 去重: 页面收到过这条且会自己弹才接手; Agent GUI 审批 (带 url) 与没开系统通知的仍由 SW 弹
eq(claimPush({ channel: "g1", seq: 10 }, { system: true, seen: 10 }), true);
eq(claimPush({ channel: "g1", seq: 11 }, { system: true, seen: 10 }), false);
eq(claimPush({ channel: "g1", seq: 10 }, { system: false, seen: 10 }), false);
eq(
  claimPush(
    { channel: "g1", seq: 10, url: "/#/agent/gui/h/s" },
    { system: true, seen: 10 },
  ),
  false,
);
eq(claimPush({ seq: 10 }, { system: true, seen: 10 }), false);
eq(claimPush({ channel: "g1" }, { system: true, seen: 10 }), false);

console.log(`page-alert.check: ${passed} 项通过`);
