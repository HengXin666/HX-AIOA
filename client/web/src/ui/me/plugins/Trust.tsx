import { Switch } from "@hx/ui/ui/switch";
import type { PluginTrustLog, TrustResult } from "@hx-aioa/protocol";
import { useState } from "react";
import { kitToast } from "../../kit/feedback";
import * as plugins from "../../../core/plugins";
import { errText } from "../parts";
import { KitBlock, KitRow, KitRowGroup } from "../../kit";
import { Note } from "./detail-parts";

const RESULT_TEXT: Record<TrustResult, string> = {
  allowed: "已自动放行",
  blocked: "没有自动放行",
  failed: "自动放行失败",
};

const when = (at: number) =>
  new Date(at).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

function line(e: PluginTrustLog): string {
  return `${when(e.at)} v${e.from} → v${e.to} ${RESULT_TEXT[e.result]}${e.why ? `: ${e.why}` : ""}`;
}

// 始终信任 (#202, 对照安卓 PluginTrust.kt): 只有主人看得到; 市场出新版且没提权时服务端自动放行
export function Trust({
  d,
  onChanged,
}: {
  d: plugins.Detail;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const id = d.manifest.id;
  const on = Boolean(d.trust);
  const major = Boolean(d.trust?.major);
  // 由私有源整源信任带上的 (#203): 在这里关不掉, 要去市场源页关整源
  const via = d.trust?.via;
  const set = async (next: boolean, withMajor: boolean) => {
    setBusy(true);
    try {
      const r = await plugins.setTrust(id, next, withMajor);
      if (r?.result) kitToast(line(r.result));
      onChanged();
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitBlock title="始终信任">
      <KitRowGroup inset={false}>
        <KitRow
          title="新版自动放行"
          sub="市场出新版时自动放行, 不用每次手动点。"
          actions={<Switch aria-label="新版自动放行" checked={on} disabled={busy || Boolean(via)} onCheckedChange={(v) => void set(v, major)} />}
        />
        {on && <KitRow title="含大版本" sub="主版本号变了也自动放行; 关着时大版本要手动放行。" actions={<Switch aria-label="含大版本" checked={major} disabled={busy || Boolean(via)} onCheckedChange={(v) => void set(true, v)} />} />}
      </KitRowGroup>
      <p className="text-xs leading-relaxed text-muted-foreground">
        新版要新权限, 新依赖服务, 新监听事件, 新接管扩展点, 或新带服务端代码 / Agent 时不会自动放行, 会发通知等你手动看。{d.source ? " 这是第三方源的插件, 信任它等于信任作者以后的改动。" : ""}
      </p>
      {via && <Note>这个插件随私有源整源信任, 要关请到 "管理市场源" 关掉 "信任此源全部插件"。</Note>}
      {(d.trustLog ?? []).length > 0 && (
        <ul className="flex flex-col gap-1 font-mono text-xs text-muted-foreground">
          {d.trustLog!.map((e) => (
            <li key={`${e.at}-${e.to}`}>{line(e)}</li>
          ))}
        </ul>
      )}
    </KitBlock>
  );
}
