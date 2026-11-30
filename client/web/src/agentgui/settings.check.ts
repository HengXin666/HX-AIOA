// 设置子页逻辑自测 (改键, 冲突, 录键, 发送键, 正文宽度档): node --import tsx client/web/src/agentgui/settings.check.ts
import { resolveWidth } from "../ui/agent/gui/ContentWidth";
import { activeRules, applyOverrides, chordOf, conflictsFor, DEFAULT_KEYBINDINGS, keyFor, keyFromEvent, matchCommand, ruleId, setActiveRules } from "./keybindings";
import { SEND_KEY, sendKeyAction } from "./send-key";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 1. 改键表叠到默认表上: 改一个, 取消一个, 其余不动
const pal = DEFAULT_KEYBINDINGS.find((r) => r.command === "commandPalette.toggle")!;
const term = DEFAULT_KEYBINDINGS.find((r) => r.command === "terminal.toggle")!;
const rules = applyOverrides({ [ruleId(pal)]: "mod+shift+k", [ruleId(term)]: "" });
ok(rules.length === DEFAULT_KEYBINDINGS.length - 1, "取消的键不在生效表里");
ok(keyFor("commandPalette.toggle", rules) === "mod+shift+k", "改过的键生效");
ok(keyFor("terminal.toggle", rules) === undefined, "取消后没有键");
ok(applyOverrides({}) === DEFAULT_KEYBINDINGS && applyOverrides(undefined) === DEFAULT_KEYBINDINGS, "没改过直接用默认表");

// 2. matchCommand 默认读生效表
const ev = (key: string, m: { shift?: boolean; ctrl?: boolean; alt?: boolean } = {}) => ({ key, code: /^\d$/.test(key) ? `Digit${key}` : `Key${key.toUpperCase()}`, ctrlKey: m.ctrl ?? true, metaKey: false, altKey: Boolean(m.alt), shiftKey: Boolean(m.shift), isComposing: false }) as unknown as KeyboardEvent;
setActiveRules(rules);
ok(matchCommand(ev("k", { shift: true }), {}) === "commandPalette.toggle", "改键后新组合打开面板");
ok(matchCommand(ev("k"), {}) === null, "改键后旧组合不再认领");
ok(activeRules() === rules, "activeRules 返回生效表");
setActiveRules(DEFAULT_KEYBINDINGS);

// 3. 冲突: 条件重叠才算; mod 与 ctrl 在非 mac 上算同一个键
ok(chordOf("mod+k") === chordOf("ctrl+k"), "非 mac 上 mod+k 等于 ctrl+k");
const c1 = conflictsFor(DEFAULT_KEYBINDINGS, ruleId(term), "mod+k", term.when);
ok(c1.length === 0, `inSession 与 !terminalFocus 两种条件不同, 不算冲突: ${c1}`);
const c2 = conflictsFor(DEFAULT_KEYBINDINGS, ruleId(pal), "mod+b", pal.when);
ok(c2.includes("sidebar.toggle"), "撞上无条件的 mod+b (左栏) 算冲突");
const newChat = DEFAULT_KEYBINDINGS.find((r) => r.command === "chat.new")!;
ok(conflictsFor(DEFAULT_KEYBINDINGS, ruleId(newChat), "mod+f", newChat.when).includes("chat.find"), "同条件同键算冲突");
ok(conflictsFor(DEFAULT_KEYBINDINGS, ruleId(pal), "mod+k", pal.when).length === 0, "和自己不算冲突");
ok(conflictsFor(DEFAULT_KEYBINDINGS, ruleId(pal), "", pal.when).length === 0, "取消的键不判冲突");

ok(conflictsFor(rules, ruleId(pal), "mod+shift+k", pal.when).length === 0, "改过键的行和自己不算冲突");
ok(conflictsFor(rules, ruleId(pal), "mod+b", pal.when).join() === "sidebar.toggle", "改过键的行只报别人");

// 4. 录键
ok(keyFromEvent({ key: "K", code: "KeyK", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, false) === "mod+shift+k", "非 mac: Ctrl+Shift+K -> mod+shift+k");
ok(keyFromEvent({ key: "k", code: "KeyK", ctrlKey: false, metaKey: true, altKey: false, shiftKey: false }, true) === "mod+k", "mac: ⌘K -> mod+k");
ok(keyFromEvent({ key: "Control", code: "ControlLeft", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false }, false) === null, "只按修饰键不收");
ok(keyFromEvent({ key: "a", code: "KeyA", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, false) === null, "不带修饰键的字母不收");
ok(keyFromEvent({ key: "F2", code: "F2", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, false) === "f2", "功能键可以单按");
ok(keyFromEvent({ key: "{", code: "BracketLeft", ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, false) === "mod+shift+[", "按物理键记 [");

// 5. 发送键
const e = (o: Partial<{ key: string; shift: boolean; mod: boolean; composing: boolean; menuOpen: boolean }> = {}) => ({ key: "Enter", shift: false, mod: false, composing: false, menuOpen: false, ...o });
ok(sendKeyAction(e(), "hi", undefined) === "pass" && sendKeyAction(e(), "hi", SEND_KEY.enter) === "pass", "默认回车交给输入框发送");
ok(sendKeyAction(e(), "hi", SEND_KEY.mod) === "newline", "总是 mod+回车: 回车换行");
ok(sendKeyAction(e({ mod: true }), "hi", SEND_KEY.mod) === "pass", "总是 mod+回车: mod+回车发送");
ok(sendKeyAction(e(), "一行", SEND_KEY.multi) === "pass", "多行模式: 一行时回车发送");
ok(sendKeyAction(e(), "两\n行", SEND_KEY.multi) === "newline", "多行模式: 多行时回车换行");
ok(sendKeyAction(e({ menuOpen: true }), "/x", SEND_KEY.mod) === "pass", "菜单开着回车仍选中候选");
ok(sendKeyAction(e({ composing: true }), "x", SEND_KEY.mod) === "pass", "输入法组字时不管");

// 6. 正文宽度档
ok(resolveWidth(1400, null) === Math.max(680, Math.min(1400 * 0.64, 920)), "舒适: 默认算法");
ok(resolveWidth(1400, "full") === 1400 - 176, "铺满: 列宽 - 176");
ok(resolveWidth(1600, "wide") === 1200 && resolveWidth(1000, "wide") === 1000 - 176, "宽: 至多 1200, 不超过可用宽");
ok(resolveWidth(1400, 700) === 700 && resolveWidth(1400, 100) === 640, "拖出来的宽度照旧夹在范围内");

console.log(`settings.check: ${n} 项通过`);
