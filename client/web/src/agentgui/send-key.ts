import type { SendKey } from "./prefs";

export const SEND_KEY = { enter: "enter", mod: "mod-enter", multi: "mod-enter-multiline" } as const satisfies Record<string, SendKey>;

// 输入框里按下回车时怎么办 (同 t3code sendShortcut):
// pass 交给 HX-UI PromptInput (回车发送, Shift+回车换行); newline 拦下让浏览器照常换行
export type SendKeyEvent = { key: string; shift: boolean; mod: boolean; composing: boolean; menuOpen: boolean };

export function sendKeyAction(e: SendKeyEvent, text: string, pref: SendKey | undefined): "pass" | "newline" {
  if (e.key !== "Enter" || e.composing || e.menuOpen || e.shift || e.mod) return "pass";
  if (pref === SEND_KEY.mod) return "newline";
  if (pref === SEND_KEY.multi && text.includes("\n")) return "newline";
  return "pass";
}

// 输入框下方的提示文字
export function sendKeyHint(pref: SendKey | undefined, mod: string): string {
  if (pref === SEND_KEY.mod) return `${mod}+回车发送, 回车换行`;
  if (pref === SEND_KEY.multi) return `回车发送; 多行时 ${mod}+回车发送`;
  return "回车发送, Shift+回车换行";
}
