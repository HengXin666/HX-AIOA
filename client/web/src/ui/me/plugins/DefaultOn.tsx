import { Switch } from "@hx/ui/ui/switch";
import { useState } from "react";
import { kitToast } from "../../kit/feedback";
import * as plugins from "../../../core/plugins";
import { errText, Group } from "../parts";

// 新账号/成员默认启用 (只有主人, 已放行的非开发插件): 打开时立即给还没表过态的成员启用, 之后新账号注册时也启用
export function DefaultOn({ d, onChanged }: { d: plugins.Detail; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const on = Boolean(d.allowed?.defaultOn);
  const set = async (next: boolean) => {
    setBusy(true);
    try {
      const r = await plugins.setDefaultOn(d.manifest.id, next);
      kitToast.success(r.defaultOn ? `已打开, 给 ${r.applied} 个成员启用了` : "已关闭, 已启用的保持不变");
      onChanged();
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group title="成员">
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>
          新账号/成员默认启用
          <span className="block text-xs text-muted-foreground">
            从没自己启用或停用过它的成员账号自动启用, 新注册的账号也一样; 成员自己停用后不会再被打开。关掉时已启用的不动。
          </span>
        </span>
        <Switch checked={on} disabled={busy} onCheckedChange={(v) => void set(v)} />
      </label>
    </Group>
  );
}
