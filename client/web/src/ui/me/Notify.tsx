import { Switch } from "@hx/ui/ui/switch";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { useUser } from "../../app/hooks";
import { notifyAll, useNotifyAll } from "../../core/notify";
import { pageAlert } from "../../core/page-alert";
import { Group } from "./parts";

type PushState = "unsupported" | "denied" | "off" | "on" | string;
type PushModule = {
  pushSupported: () => boolean;
  pushState: () => Promise<PushState> | PushState;
  enablePush: () => Promise<unknown>;
  disablePush: () => Promise<unknown>;
};
// Web Push 由 core/push.ts 提供 (W3, 另行实现); 文件不存在时 glob 为空, 整组不显示
const pushModules = import.meta.glob<PushModule>("../../core/push.ts");
const loadPush = pushModules["../../core/push.ts"];

// 设置现在只有主人能写 (#259), 子号不显示; 群 > 域 > 这一项
function NotifyAllRow() {
  const on = useNotifyAll();
  const set = (v: boolean) =>
    notifyAll
      .set(v)
      .catch((e: unknown) =>
        kitToast.error(e instanceof Error ? e.message : String(e)),
      );
  return (
    <Group title="提醒">
      <div
        className="flex items-center justify-between gap-3 text-sm"
        data-notify-all=""
      >
        <span className="text-foreground">所有消息都提醒</span>
        <Switch checked={on} onCheckedChange={(v) => void set(v)} />
      </div>
      <p className="text-xs text-muted-foreground">
        关着时只提醒 @我, 自己的 Agent 与单聊;
        群或域单独设的提醒排在这一项前面。
      </p>
    </Group>
  );
}

export default function Notify() {
  const owner = useUser()?.role === "owner";
  return (
    <div className="flex flex-col gap-3">
      {owner && <NotifyAllRow />}
      <PageNotifyGroup />
      <PushGroup />
    </div>
  );
}

// 页面开着但在后台时弹系统通知 (#416): 只在点开关时申请权限, 不在加载时问
function PageNotifyGroup() {
  const [on, setOn] = useState(pageAlert.systemOn);
  const perm = pageAlert.permission();
  if (perm === "unsupported") return null;
  const toggle = async (v: boolean) => {
    const ok = await pageAlert.setSystem(v);
    setOn(ok);
    if (v && !ok) kitToast.error("浏览器没有允许通知, 请在站点设置里放开");
  };
  return (
    <Group title="页面开着时">
      <div
        className="flex items-center justify-between gap-3 text-sm"
        data-page-notify=""
      >
        <span className="text-foreground">在后台时弹系统通知</span>
        <Switch
          checked={on}
          disabled={perm === "denied"}
          onCheckedChange={(v) => void toggle(v)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {perm === "denied"
          ? "浏览器已拒绝通知权限, 请在站点设置里放开。"
          : "在页面里看别的会话时, 顶部出横幅; 标签页标题带提醒数。提醒哪些消息跟上面的提醒设置走。"}
      </p>
    </Group>
  );
}

function PushGroup() {
  const [mod, setMod] = useState<PushModule | null>(null);
  const [state, setState] = useState<PushState>("off");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadPush?.().then(async (m) => {
      if (!m.pushSupported()) return;
      setMod(m);
      setState(await m.pushState());
    });
  }, []);
  if (!mod)
    return (
      <Group title="通知">
        <p className="text-sm text-muted-foreground">
          这个浏览器不支持 Web Push, 只在页面开着时收到消息。
        </p>
      </Group>
    );
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await (on ? mod.enablePush() : mod.disablePush());
      setState(await mod.pushState());
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group title="通知">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-foreground">页面关闭时也推送通知</span>
        <Switch
          checked={state === "on"}
          disabled={busy || state === "denied" || state === "unconfigured"}
          onCheckedChange={(v) => void toggle(v)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {state === "denied"
          ? "浏览器已拒绝通知权限, 请在站点设置里放开。"
          : state === "unconfigured"
            ? "服务端没有配置 Web Push (VAPID)。"
            : "浏览器进程没在运行时收不到; Chrome 的推送服务在 FCM, 大陆网络需要自己的代理。"}
      </p>
    </Group>
  );
}
