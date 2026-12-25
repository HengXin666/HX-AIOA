import type { ReleaseFile, ReleaseFileItem, ReleaseKind } from "@hx-aioa/protocol";
import { releaseNotes, type ReleaseNotes } from "./release-notes-model";

// 更新说明的截图假数据 (#787, settings.harness &notes=): 形状同部署时 tools/release_notes.py --web 写的 release-notes.json
// (合入日一天一版, 每条 功能区 / 一句话 / 种类 / PR 号 / 合入时间), 时刻相对现在平移
const DAY = 86_400_000;
const HOUR = 3_600_000;
const TZ_MS = 8 * HOUR;
// [几天前, 功能区, 一句话, 种类, PR 号, 子类 / 亮点 (#1498)]
type Extra = Pick<ReleaseFileItem, "topic" | "img" | "href">;
const SHOT = "https://raw.githubusercontent.com/HengXin666/hxoa-assets/4b8e8bd5daaa61c3a5dae828457a78441a48a4ee/HengXin666/HX-AIOA/2026-12/505a4388-14-reactions-light.png";
const RAW: [number, string, string, ReleaseKind, number, Extra?][] = [
  [0.1, "账号与设置", "侧栏底部新增 更新动态: 有没看过的版本时标出版本号, 点开是独立的更新页", "feat", 800],
  [0.1, "账号与设置", "新版本第一次打开时弹 更新了什么, 关掉后随时能在 更新动态 再看", "feat", 800],
  [0.3, "群聊", "回合卡的 执行记录 只列这一回合的步骤, 不再混进以前的对话", "feat", 799, { topic: "工作中与进度" }],
  [0.3, "群聊", "执行记录里生成的图片与附件显示缩略图, 点开看大图并可左右翻", "feat", 799, { topic: "图片与链接" }],
  [0.3, "云 Agent", "网关回传的图片在执行记录里也能看, 群成员看到的是群文件那一份", "feat", 799, { topic: "桥接与网关" }],
  [0.4, "群聊", "长按消息贴表情, 气泡下显示表情和人数, 长按表情看谁贴了", "feat", 795, { topic: "表情", img: SHOT, href: "#/updates" }],
  [0.5, "群聊", "Multica 排法下回合卡不再多画一条侧色条", "fix", 798, { topic: "工作中与进度" }],
  [0.5, "群聊", "回合卡收起后头像不再错位", "fix", 793, { topic: "工作中与进度" }],
  [1.2, "外观", "外观 → 聊天样式 可选 Multica 排法: 所有人靠左, 正文不套气泡", "feat", 797],
  [1.4, "其他", "群信息页点开不再转圈, 成员先显示上次记住的一页", "perf", 784],
  [1.6, "云 Agent", "网关重复回调时回合卡不再多出一段重复回复", "fix", 791],
  [3.2, "外观", "外观的颜色只在 强调色 一处选", "feat", 780],
  [3.5, "群聊", "工作轨弹层带上它在本群做的活", "feat", 779],
  [3.6, "云 Agent", "接入弹窗的复制框中文词不从中间断开", "fix", 772],
  [6.2, "信息流", "信息流 今天 页按你在做的事分组, 关系不大的收在最后", "feat", 732],
  [6.4, "其他", "云 Agent 额度条读数与刻度对齐", "other", 731],
];

const iso = (at: number): string => `${new Date(at + TZ_MS).toISOString().slice(0, 19)}+08:00`;
const dayOf = (at: number): string => new Date(at + TZ_MS).toISOString().slice(0, 10);

/** 假的 release-notes.json (新到旧)。 */
export function mockFile(now = Date.now()): ReleaseFile {
  const versions: ReleaseFile["versions"] = [];
  for (const [d, area, text, kind, pr, extra] of RAW) {
    const at = now - d * DAY - HOUR;
    const day = dayOf(at);
    let v = versions[versions.length - 1];
    if (v?.day !== day) versions.push((v = { version: day.split("-").map(Number).join("."), day, items: [] }));
    const item: ReleaseFileItem = { area, text, kind, pr, merged: iso(at), ...extra };
    v.items.push(item);
  }
  return { versions };
}

export const mockNotes = (now = Date.now()): ReleaseNotes => releaseNotes(mockFile(now));
