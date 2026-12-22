import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { Textarea } from "@hx/ui/ui/textarea";
import type { PluginSettingItem } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { saveSettings, settingsOf } from "../../../core/plugin-ext";
import { errText } from "../parts";
import { KitBlock } from "../../kit";

type Draft = Record<string, unknown>;
const JSON_TYPES = ["object", "array"];

// object / array 用 JSON 文本编辑, 存的时候再解析
const textOf = (i: PluginSettingItem, v: unknown) => (JSON_TYPES.includes(i.type) ? JSON.stringify(v ?? (i.type === "array" ? [] : {}), null, 2) : v === null || v === undefined ? "" : String(v));
function parse(i: PluginSettingItem, raw: string): unknown {
  if (raw.trim() === "") return null;
  if (i.type === "number") {
    const n = Number(raw);
    if (!Number.isFinite(n)) throw new Error(`${i.title} 要填数字`);
    return n;
  }
  if (JSON_TYPES.includes(i.type)) return JSON.parse(raw) as unknown;
  return raw;
}

/** 插件设置 (settings 扩展点, #176): 清单声明的设置项, 空着就是默认值; 与安卓插件详情同一份接口 */
export function PluginSettings({ id }: { id: string }) {
  const [items, setItems] = useState<PluginSettingItem[] | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    settingsOf(id).then(
      (v) => setItems(v.items),
      () => setItems([]),
    );
  }, [id]);
  if (!items?.length) return null;
  const edit = (k: string, v: unknown) => setDraft({ ...draft, [k]: v });
  const shown = (i: PluginSettingItem) => (i.id in draft ? String(draft[i.id]) : textOf(i, i.value));
  const save = async () => {
    setBusy(true);
    try {
      const values = Object.fromEntries(items.filter((i) => i.id in draft).map((i) => [i.id, i.type === "boolean" ? draft[i.id] : parse(i, String(draft[i.id]))]));
      setItems((await saveSettings(id, values)).items);
      setDraft({});
      kitToast.success("设置已保存");
    } catch (e) {
      kitToast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitBlock title="设置">
      {items.map((i) => (
        <label key={i.id} className="flex flex-col gap-1 text-sm">
          <span className="flex items-center justify-between gap-3">
            {i.title}
            {i.type === "boolean" && <Switch checked={Boolean(i.id in draft ? draft[i.id] : i.value)} onCheckedChange={(v) => edit(i.id, v)} />}
          </span>
          {(i.type === "string" || i.type === "number") && <Input inputMode={i.type === "number" ? "decimal" : "text"} placeholder={i.default === undefined ? "" : `默认 ${String(i.default)}`} value={shown(i)} onChange={(e) => edit(i.id, e.target.value)} />}
          {JSON_TYPES.includes(i.type) && <Textarea className="font-mono text-xs" rows={4} value={shown(i)} onChange={(e) => edit(i.id, e.target.value)} />}
        </label>
      ))}
      <Button className="self-start" size="sm" disabled={busy || Object.keys(draft).length === 0} onClick={() => void save()}>
        {busy ? "保存中" : "保存设置"}
      </Button>
    </KitBlock>
  );
}
