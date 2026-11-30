import { Emitter } from "../core/emitter";

// 窄屏快捷键行: Ctrl / Alt 是 "粘滞" 的, 按一下后作用于下一个输入
export const KEYS = [
  { id: "esc", label: "Esc", seq: "\x1b" },
  { id: "tab", label: "Tab", seq: "\t" },
  { id: "ctrl", label: "Ctrl", mod: true },
  { id: "alt", label: "Alt", mod: true },
  { id: "left", label: "←", seq: "\x1b[D" },
  { id: "up", label: "↑", seq: "\x1b[A" },
  { id: "down", label: "↓", seq: "\x1b[B" },
  { id: "right", label: "→", seq: "\x1b[C" },
  { id: "pipe", label: "|", seq: "|" },
  { id: "tilde", label: "~", seq: "~" },
  { id: "dash", label: "-", seq: "-" },
  { id: "slash", label: "/", seq: "/" },
] as const;

class Mods {
  readonly changed = new Emitter<void>();
  ctrl = false;
  alt = false;
  key = () => `${this.ctrl}${this.alt}`;

  toggle(m: "ctrl" | "alt"): void {
    this[m] = !this[m];
    this.changed.emit();
  }

  // 把粘滞的修饰键作用到这次输入上, 然后松开
  apply(data: string): string {
    if (!this.ctrl && !this.alt) return data;
    let out = data;
    if (this.ctrl && data.length === 1) {
      const c = data.toUpperCase().charCodeAt(0);
      // Ctrl+@..._ 与 Ctrl+? 的标准映射
      if (c >= 0x40 && c <= 0x5f) out = String.fromCharCode(c - 0x40);
      else if (data === "?") out = "\x7f";
      else if (data === " ") out = "\x00";
    }
    if (this.alt) out = `\x1b${out}`;
    this.ctrl = false;
    this.alt = false;
    this.changed.emit();
    return out;
  }
}

export const mods = new Mods();
