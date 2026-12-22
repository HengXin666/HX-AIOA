import { Switch } from "@hx/ui/ui/switch";
import { useState } from "react";
import { kitToast } from "../../kit/feedback";
import * as plugins from "../../../core/plugins";
import { errText } from "../parts";
import { KitBlock, KitRow, KitRowGroup } from "../../kit";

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
    <KitBlock title="成员">
      <KitRowGroup inset={false}>
        <KitRow
          title="新账号/成员默认启用"
          sub="没表过态的成员与新注册账号自动启用; 成员自己停用后不再打开, 关掉时已启用的不动。"
          lines={3}
          actions={<Switch aria-label="新账号/成员默认启用" checked={on} disabled={busy} onCheckedChange={(v) => void set(v)} />}
        />
      </KitRowGroup>
    </KitBlock>
  );
}
