import { AGENT_NAME_MAX, CTX_FEED, CTX_FEED_SUB, PATH_CHAT_AGENT, agentNameError, roomAgentNames, type ChatAgent } from "@hx-aioa/protocol";
import { Label } from "@hx/ui/ui/label";
import { Switch } from "@hx/ui/ui/switch";
import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api, fill } from "../../../core/auth";
import { chats, titleOf } from "../../../core/chats";
import { useChatBots } from "../../../core/ctx";
import { KitAvatarEdit, KitInlineEdit } from "../../kit";
import { feedOn, SWITCH_ON } from "../info/model";
import { Button } from "@hx/ui/ui/button";
import { faces } from "../../../core/faces";
import { saveFace } from "../../../core/face-save";
import { agentKitFace, useAgentFace } from "../AgentFace";

type AgentPatch = Partial<Pick<ChatAgent, "name" | "reads" | "autoMajor" | "feed">>;
type Save = { state: "idle" | "saving" | "saved" | "failed"; msg?: string };

/** 每一项改了就存 (#201), 没有 "保存" 按钮; 状态在右上角。 */
export function useAutoSave(channel: string, keyId: string) {
  const [save, setSave] = useState<Save>({ state: "idle" });
  const patch = async (p: AgentPatch): Promise<boolean> => {
    setSave({ state: "saving" });
    try {
      await api(fill(PATH_CHAT_AGENT, channel, keyId), { method: "PATCH", body: JSON.stringify(p) });
      setSave({ state: "saved" });
      return true;
    } catch (e) {
      setSave({ state: "failed", msg: e instanceof Error ? e.message : String(e) });
      return false;
    }
  };
  return { save, patch };
}

export function SaveState({ save }: { save: Save }) {
  if (save.state === "idle") return <span className="text-xs text-muted-foreground">改动自动保存</span>;
  if (save.state === "saving")
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <LoaderCircle className="size-3 motion-safe:animate-spin" />
        正在保存
      </span>
    );
  if (save.state === "saved")
    return (
      <span className="flex items-center gap-1 text-xs text-success">
        <Check className="size-3" />
        已保存
      </span>
    );
  return (
    <span className="flex items-center gap-1 text-xs text-destructive" title={save.msg}>
      <CircleAlert className="size-3" />
      保存失败: {save.msg}
    </span>
  );
}

function Line({ k, children, sub }: { k: string; children: ReactNode; sub?: string }) {
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5 sm:flex-row sm:items-start sm:gap-3">
      <span className="w-24 shrink-0 pt-1.5 text-sm text-muted-foreground">{k}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {children}
        {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
      </div>
    </div>
  );
}

/** 基本设置: 名字, 可读的群, 回复按信息流展示 (紧跟可读的群, 同安卓 "基本" 段), 大更新自动执行 (实时保存); 接法, 插件只读。 */
export function AgentBasics({ channel, a, patch }: { channel: string; a: ChatAgent; patch: (p: AgentPatch) => Promise<boolean> }) {
  const others = chats.ordered().filter((c) => c.channel !== channel && c.view !== "mail");
  const rooms = [{ channel, title: "本群" }, ...others.map((c) => ({ channel: c.channel, title: titleOf(c) }))];
  // 改名同接入弹窗: 不能与群里别的 Agent 重名 (#586), 自己不算
  const room = roomAgentNames({ bots: useChatBots(channel)?.filter((b) => b.joined), agents: chats.meta(channel)?.agents?.filter((x) => x.keyId !== a.keyId) });
  const face = useAgentFace(channel, a.sourceId);
  const [reads, setReads] = useState(a.reads);
  useEffect(() => setReads(a.reads), [a.reads]);
  // 回复按信息流展示 (#710): 乐观更新, 失败退回, 原因在右上角保存状态里 (同群资料里用户触发的 Agent 管理弹层)
  const [feed, setFeed] = useState(feedOn(a));
  useEffect(() => setFeed(feedOn(a)), [a]);
  const flipFeed = (v: boolean) => {
    setFeed(v);
    void patch({ feed: v }).then((ok) => ok || setFeed(!v));
  };
  const toggle = (ch: string, on: boolean) => {
    const next = on ? [...reads, ch] : reads.filter((x) => x !== ch);
    setReads(next);
    void patch({ reads: next });
  };
  return (
    <div className="flex flex-col divide-y divide-border/60 rounded-xl border border-border bg-card/40">
      <Line k="头像" sub="点头像换图; 群里 @ 候选, 消息, 成员栏都用这张, 没设时是产品图标。">
        <div className="flex items-center gap-2">
          <KitAvatarEdit face={agentKitFace(face, a.sourceId)} name={a.name} label="Agent 头像" size="lg" onSave={(img) => saveFace({ kind: "sender", sid: a.sourceId }, img)} />
          {face?.avatar && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void faces.patchSender(a.sourceId, { avatar: null })}>
              恢复默认
            </Button>
          )}
        </div>
      </Line>
      <Line k="名字" sub="点名字就地改; 就是它在群里发言的名字, 改名后它下次拉指令时自动换上。">
        <KitInlineEdit value={a.name} label="名字" maxLength={AGENT_NAME_MAX} validate={(v) => agentNameError(v, room)} onSave={(name) => void patch({ name })} className="pt-1.5 text-sm" />
      </Line>
      <Line k="可读的群" sub="它总能往本群发消息; 打开的群它才读得到。本群一般要开, 不然它看不到你说的话。改了马上生效, 密钥不变。">
        <div className="flex max-h-44 flex-col gap-1.5 overflow-y-auto rounded-md border border-border p-2">
          {rooms.map((c) => (
            <Label key={c.channel} className="flex items-center gap-2 text-sm font-normal">
              <Switch size="sm" className={SWITCH_ON} checked={reads.includes(c.channel)} onCheckedChange={(v) => toggle(c.channel, v)} />
              <span className="truncate">{c.title}</span>
            </Label>
          ))}
        </div>
      </Line>
      <Line k="信息流" sub={CTX_FEED_SUB}>
        <Label className="flex items-center gap-2 pt-1 text-sm font-normal">
          <Switch className={SWITCH_ON} checked={feed} onCheckedChange={flipFeed} />
          {CTX_FEED}
        </Label>
      </Line>
      <Line k="接法">
        <span className="pt-1.5 text-sm text-foreground">{a.mode === "push" ? "仅推送 (用它自己的定时跑, 按你的回话调整推送)" : "完整接入"}</span>
      </Line>
      {a.plugin && (
        <Line k="插件">
          <span className="pt-1.5 text-sm text-foreground">{a.plugin}</span>
        </Line>
      )}
      <Line k="大更新" sub={`开着时遇到大版本自己运行 hxaioa update (只装官方 release 并校验 sha256); 关着时等你在群里回 "同意更新"。拨动马上生效, 不用重发接入语。`}>
        <Label className="flex items-center gap-2 pt-1 text-sm font-normal">
          <Switch className={SWITCH_ON} checked={Boolean(a.autoMajor)} onCheckedChange={(v) => void patch({ autoMajor: v })} />
          自动执行
        </Label>
      </Line>
    </div>
  );
}
