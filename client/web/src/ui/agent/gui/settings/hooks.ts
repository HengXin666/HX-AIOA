import { useCallback, useEffect, type KeyboardEvent } from "react";
import { isMac } from "../../../../agentgui/keybindings";
import { agPrefs, useAgPrefs } from "../../../../agentgui/prefs";
import { sendKeyAction } from "../../../../agentgui/send-key";

// 界面字号 (同 t3code fontSizeInterface): 工作台挂着时改根字号, rem 跟着缩放; 离开工作台还原
export function useAppearance(): void {
  const { fontSize } = useAgPrefs();
  useEffect(() => {
    if (!fontSize) return;
    const root = document.documentElement;
    const prev = root.style.fontSize;
    root.style.fontSize = `${fontSize}px`;
    return () => void (root.style.fontSize = prev);
  }, [fontSize]);
}

// 发送键: 挂在输入框外层的 onKeyDownCapture; 该换行时拦下回车, 不让 PromptInput 发出去 (浏览器照常插入换行)
export function useSendKeyCapture(): (e: KeyboardEvent) => void {
  return useCallback((e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName !== "TEXTAREA") return;
    const ev = { key: e.key, shift: e.shiftKey, mod: isMac() ? e.metaKey : e.ctrlKey, composing: e.nativeEvent.isComposing, menuOpen: t.getAttribute("aria-expanded") === "true" };
    if (sendKeyAction(ev, (t as HTMLTextAreaElement).value, agPrefs.get().sendKey) === "newline") e.stopPropagation();
  }, []);
}
