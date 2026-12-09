import { Input } from "@hx/ui/ui/input";
import { useState } from "react";
import { KitOverlay } from "../kit";

const LABEL_MAX = 80;

// 改名 / 新建分组共用的单行输入框; 提交成功才关
export function TextDialog({ title, initial = "", placeholder, onSubmit, onClose }: { title: string; initial?: string; placeholder?: string; onSubmit: (v: string) => Promise<unknown>; onClose: () => void }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const v = value.trim();
  const save = async () => {
    if (!v || busy) return;
    setBusy(true);
    try {
      await onSubmit(v);
      onClose();
    } catch {
      // 出错由调用方提示, 框留着
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitOverlay open onClose={onClose} size="sm" title={title} onSubmit={() => void save()} action={{ label: "保存", disabled: !v || busy }}>
      <Input autoFocus value={value} maxLength={LABEL_MAX} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} />
    </KitOverlay>
  );
}
