import { pluginViewPath, type EventAction, type ViewReply } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useState } from "react";
import { kitToast } from "../kit/feedback";
import { api } from "../../core/auth";

const variantOf = (s: EventAction["style"]) => (s === "danger" ? "destructive" : s === "primary" ? "default" : "outline");

/**
 * 插件消息上的按钮 (#223): 与安卓系统通知上的同一组, 点了直接调插件界面动作 (POST plugin-view/{插件}/{界面}), 结果用提示显示。
 * 要先输入一句的按钮 (act.input) 只在安卓通知里有, 这里不画。
 */
export function NoticeActs({ actions }: { actions?: EventAction[] }) {
  const [busy, setBusy] = useState(false);
  const acts = (actions ?? []).filter((a) => a.act && !a.act.input);
  if (!acts.length) return null;
  const run = async (a: EventAction) => {
    const t = a.act!;
    setBusy(true);
    try {
      const r = await api<ViewReply>(pluginViewPath(t.plugin, t.view), { method: "POST", body: JSON.stringify({ call: a.id, ...(t.args ? { args: t.args } : {}) }) });
      kitToast.success(r.toast ?? `${a.label}: 已完成`);
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {acts.map((a) => (
        <Button key={a.id} size="xs" variant={variantOf(a.style)} disabled={busy} onClick={() => void run(a)}>
          {a.label}
        </Button>
      ))}
    </span>
  );
}
