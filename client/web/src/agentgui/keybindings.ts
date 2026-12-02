// 工作台快捷键: 照搬 t3code 的 "按键 -> 命令 + when 条件" 模型与默认键位 (只取本端有的命令)
export type Command =
  | "commandPalette.toggle"
  | "sidebar.toggle"
  | "rightPanel.toggle"
  | "diff.toggle"
  | "chat.new"
  | "chat.find"
  | "filePicker.toggle"
  | "projectSearch.toggle"
  | "thread.previous"
  | "thread.next"
  | "thread.pin"
  | "thread.settle"
  | "thread.copyReference"
  | "modelPicker.toggle"
  | "composer.mode"
  | "composer.stash"
  | "composer.workspace"
  | "pullRequest.copyNumber"
  | "thread.undo"
  | "rightPanel.toggleMaximized"
  | "appearance.cycle"
  | "preview.toggle"
  | "host.picker"
  | "git.branchPicker"
  | "turn.stop"
  | "queue.steer"
  | "queue.edit"
  | "shortcuts.open"
  | "terminal.toggle"
  | "usage.open"
  | `thread.jump.${number}`;

export type When = "composerFocus" | "turnRunning" | "inSession" | "editableFocus" | "terminalFocus";
// id: 改过键的行带着默认行的 id, 判冲突时认得出是自己
export type Rule = { key: string; command: Command; when?: string; id?: string };

// 焦点在终端里时只放行 左栏 / 右栏 / 终端 的开关, 其余 (mod+k 等) 交给终端 (同 t3code 的 !terminalFocus)
const JUMP = Array.from({ length: 9 }, (_, i): Rule => ({ key: `mod+${i + 1}`, command: `thread.jump.${i + 1}`, when: "!terminalFocus" }));

export const DEFAULT_KEYBINDINGS: Rule[] = [
  { key: "mod+k", command: "commandPalette.toggle", when: "!terminalFocus" },
  { key: "mod+b", command: "sidebar.toggle" },
  { key: "mod+alt+b", command: "rightPanel.toggle", when: "inSession" },
  { key: "mod+d", command: "diff.toggle", when: "!terminalFocus && inSession" },
  { key: "mod+n", command: "chat.new", when: "!terminalFocus" },
  { key: "mod+shift+o", command: "chat.new", when: "!terminalFocus" },
  { key: "mod+f", command: "chat.find", when: "!terminalFocus" },
  { key: "mod+p", command: "filePicker.toggle", when: "!terminalFocus && inSession" },
  { key: "mod+shift+f", command: "projectSearch.toggle", when: "!terminalFocus && inSession" },
  { key: "mod+shift+[", command: "thread.previous", when: "!terminalFocus" },
  { key: "mod+shift+]", command: "thread.next", when: "!terminalFocus" },
  { key: "mod+shift+p", command: "thread.pin", when: "!terminalFocus && inSession" },
  { key: "mod+shift+s", command: "thread.settle", when: "!terminalFocus && inSession" },
  { key: "mod+shift+c", command: "thread.copyReference", when: "!terminalFocus && inSession" },
  { key: "mod+shift+m", command: "modelPicker.toggle", when: "!terminalFocus && inSession" },
  { key: "mod+shift+a", command: "composer.mode", when: "!terminalFocus && inSession" },
  { key: "mod+s", command: "composer.stash", when: "!terminalFocus && inSession" },
  { key: "mod+shift+x", command: "composer.workspace", when: "!terminalFocus && !inSession" },
  { key: "mod+shift+k", command: "pullRequest.copyNumber", when: "!terminalFocus && inSession" },
  { key: "mod+z", command: "thread.undo", when: "!terminalFocus && !editableFocus && inSession" },
  { key: "mod+alt+e", command: "rightPanel.toggleMaximized", when: "inSession" },
  { key: "mod+alt+shift+a", command: "appearance.cycle", when: "!terminalFocus" },
  { key: "mod+shift+j", command: "preview.toggle", when: "!terminalFocus && inSession" },
  { key: "mod+shift+h", command: "host.picker", when: "!terminalFocus" },
  { key: "mod+shift+g", command: "git.branchPicker", when: "!terminalFocus && inSession" },
  { key: "mod+.", command: "turn.stop", when: "!terminalFocus && inSession" },
  { key: "mod+shift+enter", command: "queue.steer", when: "!terminalFocus && inSession" },
  { key: "alt+arrowup", command: "queue.edit", when: "composerFocus" },
  { key: "mod+/", command: "shortcuts.open", when: "!terminalFocus" },
  { key: "mod+j", command: "terminal.toggle", when: "inSession" },
  { key: "mod+u", command: "usage.open", when: "!terminalFocus" },
  ...JUMP,
];

export const COMMAND_LABEL: Record<string, string> = {
  "commandPalette.toggle": "命令面板",
  "sidebar.toggle": "收起 / 展开左栏",
  "rightPanel.toggle": "收起 / 展开右栏",
  "diff.toggle": "打开改动",
  "chat.new": "新会话",
  "chat.find": "在会话里查找 (会话外: 搜索会话)",
  "filePicker.toggle": "打开文件",
  "projectSearch.toggle": "在项目里搜索",
  "thread.previous": "上一个会话",
  "thread.next": "下一个会话",
  "thread.pin": "置顶 / 取消置顶",
  "thread.settle": "归档 / 取消归档",
  "thread.copyReference": "复制会话链接",
  "modelPicker.toggle": "模型面板",
  "composer.mode": "轮换权限模式",
  "composer.stash": "暂存 / 取回草稿",
  "composer.workspace": "新会话运行位置: 本地 / 新 worktree",
  "pullRequest.copyNumber": "复制当前分支的 PR 号",
  "thread.undo": "撤销最后一轮 (回到它之前的快照)",
  "rightPanel.toggleMaximized": "右栏最大化 / 还原",
  "appearance.cycle": "外观轮换: 亮 / 暗 / 跟随系统",
  "preview.toggle": "打开 / 收起预览 (主机端口)",
  "host.picker": "选主机",
  "git.branchPicker": "git 菜单 (切换 / 新建分支)",
  "turn.stop": "停止这一轮",
  "queue.steer": "排队的第一条插话",
  "queue.edit": "编辑最后一条排队消息",
  "shortcuts.open": "快捷键一览",
  "terminal.toggle": "终端",
  "usage.open": "用量页",
  "thread.jump": "跳到第 n 个会话",
};

// 生效中的键位 = 默认键位叠上用户改过的 (prefs.ts 读到改键后调 setActiveRules)
let active: Rule[] = DEFAULT_KEYBINDINGS;
export const activeRules = (): Rule[] => active;
export function setActiveRules(r: Rule[]): void {
  active = r;
}

// 一条默认键位的稳定 id: 命令 + 默认按键 (同一命令可有多个键)
export const ruleId = (r: Rule): string => r.id ?? `${r.command}|${r.key}`;

// 改键表 { 行 id: 新按键 }, 空串表示取消这个键; 只认默认表里有的行
export function applyOverrides(over: Record<string, string> | undefined, base: Rule[] = DEFAULT_KEYBINDINGS): Rule[] {
  if (!over || !Object.keys(over).length) return base;
  return base.flatMap((r) => {
    const k = over[ruleId(r)];
    if (k === undefined) return [r];
    return k ? [{ ...r, key: k, id: ruleId(r) }] : [];
  });
}

export const isMac = (): boolean => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// "mod+shift+[" -> 规范化的按键集合; mod 在 mac 上是 cmd, 其它是 ctrl
type Parsed = { ctrl: boolean; meta: boolean; alt: boolean; shift: boolean; key: string };
function parse(key: string): Parsed {
  const parts = key.toLowerCase().split("+");
  const k = parts.pop() as string;
  const has = (m: string) => parts.includes(m);
  const mac = isMac();
  return { ctrl: has("ctrl") || (has("mod") && !mac), meta: has("cmd") || has("meta") || (has("mod") && mac), alt: has("alt"), shift: has("shift"), key: k };
}

// 按物理键匹配, shift+[ 在美式键盘上 e.key 是 "{"
const SHIFTED: Record<string, string> = { "{": "[", "}": "]", "?": "/", ">": ".", "<": ",", "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8", "(": "9" };
function keyOf(e: KeyboardEvent): string {
  const k = e.key.toLowerCase();
  if (e.code.startsWith("Digit")) return e.code.slice(5);
  if (e.code === "BracketLeft") return "[";
  if (e.code === "BracketRight") return "]";
  if (e.code === "Slash") return "/";
  if (e.code === "Period") return ".";
  return SHIFTED[k] ?? k;
}

function whenOk(expr: string | undefined, ctx: Partial<Record<When, boolean>>): boolean {
  if (!expr) return true;
  return expr.split("&&").every((p) => {
    const t = p.trim();
    return t.startsWith("!") ? !ctx[t.slice(1) as When] : Boolean(ctx[t as When]);
  });
}

export function matchCommand(e: KeyboardEvent, ctx: Partial<Record<When, boolean>>, rules: Rule[] = active): Command | null {
  if (e.isComposing) return null;
  const k = keyOf(e);
  for (const r of rules) {
    const p = parse(r.key);
    if (p.key !== k || p.ctrl !== e.ctrlKey || p.meta !== e.metaKey || p.alt !== e.altKey || p.shift !== e.shiftKey) continue;
    if (whenOk(r.when, ctx)) return r.command;
  }
  return null;
}

// 显示用: mac 用符号, 其它用 Ctrl+
export function formatKey(key: string): string[] {
  const mac = isMac();
  return key.split(/\+(?!$)/).map((p) => {
    const l = p.toLowerCase();
    if (l === "mod") return mac ? "⌘" : "Ctrl";
    if (l === "alt") return mac ? "⌥" : "Alt";
    if (l === "shift") return mac ? "⇧" : "Shift";
    if (l === "ctrl") return mac ? "⌃" : "Ctrl";
    return p.length === 1 ? p.toUpperCase() : p;
  });
}

export function keyFor(command: Command, rules: Rule[] = active): string | undefined {
  return rules.find((r) => r.command === command)?.key;
}

// 规范化后的按键, 用来判冲突: mod+k 与 ctrl+k 在非 mac 上相同
export function chordOf(key: string): string {
  const p = parse(key);
  return `${p.ctrl ? "c" : ""}${p.meta ? "m" : ""}${p.alt ? "a" : ""}${p.shift ? "s" : ""}:${p.key}`;
}

// 同 t3code conflictsWithWhen: 有一边无条件, 或条件相同, 就算会同时生效
const overlaps = (a?: string, b?: string): boolean => !a || !b || a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

// 把 key 用在 id 这一行 (条件 when) 时, 会和哪些命令撞
export function conflictsFor(rules: Rule[], id: string, key: string, when?: string): Command[] {
  if (!key) return [];
  const c = chordOf(key);
  const hit = rules.filter((r) => ruleId(r) !== id && chordOf(r.key) === c && overlaps(r.when, when)).map((r) => r.command);
  return [...new Set(hit)];
}

const MODIFIER_KEYS = new Set(["control", "meta", "alt", "shift", "os", "altgraph"]);
const BARE_OK = /^(f\d{1,2}|escape)$/;

// 录键: 按下的组合 -> "mod+shift+k"; 只按修饰键返回 null; 没有 ctrl / cmd / alt 的普通键不收 (会吃掉打字)
export function keyFromEvent(e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, mac = isMac()): string | null {
  const raw = e.key.toLowerCase();
  if (MODIFIER_KEYS.has(raw)) return null;
  const k = keyOf(e as KeyboardEvent);
  const mod = mac ? e.metaKey : e.ctrlKey;
  const ctrl = mac && e.ctrlKey;
  const meta = !mac && e.metaKey;
  if (!mod && !ctrl && !meta && !e.altKey && !BARE_OK.test(k)) return null;
  const parts = [mod && "mod", ctrl && "ctrl", meta && "meta", e.altKey && "alt", e.shiftKey && "shift"].filter(Boolean) as string[];
  return [...parts, k].join("+");
}
