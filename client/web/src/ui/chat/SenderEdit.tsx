import type { SenderMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { useFaces } from "../../app/hooks";
import { faces } from "../../core/faces";
import { brandOf } from "../../agentgui/brands";
import { KitAvatar } from "../kit";
import { AvatarEdit } from "./AvatarEdit";

// 主人改发送者的名字与头像 (#416, 对照安卓 Senders.kt SenderEditSheet): 云 Agent 只有一个名字 (#139), 直接改; 系统发送者改的是别名, 留空用默认名
const NAME_MAX = 32;
const FACE_PX = 48;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const senderName = (s: SenderMeta) => s.alias ?? s.name;

// 只画设过的头像, Agent 没设时认品牌; 都没有返回 null, 不分配吉祥物
export const hasFace = (s: SenderMeta) => Boolean(s.avatar) || (Boolean(s.agent) && brandOf(agentKey(s)) !== null);
const agentKey = (s: SenderMeta) => `${senderName(s)} ${s.name} ${s.sid}`;

export function SenderFace({ s, size }: { s: SenderMeta; size: number }) {
  if (!hasFace(s)) return null;
  return <KitAvatar face={s.agent ? { kind: "agent", brand: agentKey(s), photo: s.avatar } : { kind: "other", photo: s.avatar }} name={senderName(s)} size={size} />;
}

export function SenderEditDialog({ sid, onClose }: { sid: string | null; onClose: () => void }) {
  useFaces();
  const s = sid ? faces.sender(sid) : undefined;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!sid) return;
    setErr("");
    const cur = faces.sender(sid);
    setName(cur ? (cur.agent ? cur.name : (cur.alias ?? "")) : "");
    if (!cur) void faces.refresh();
  }, [sid]);
  const run = async (task: Promise<unknown>, ok: string) => {
    setBusy(true);
    setErr("");
    try {
      await task;
      kitToast.success(ok);
      return true;
    } catch (e) {
      setErr(errText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveName = async () => {
    if (!s) return;
    const v = name.trim();
    if (s.agent && !v) return setErr("Agent 要有名字");
    if (await run(faces.patchSender(s.sid, { alias: v || null }), "名字已保存")) onClose();
  };
  return (
    <Dialog open={sid !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>名字与头像</DialogTitle>
          <DialogDescription>所有群里这个发送者都会换掉, 其它设备同步; 改名后新消息按新名字发。</DialogDescription>
        </DialogHeader>
        {!s ? (
          <p className="text-sm text-muted-foreground">这个发送者还没登记 (不是系统发送者或 Agent), 只能看。</p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <AvatarEdit label={hasFace(s) ? "换头像" : "设置头像"} hint={!hasFace(s)} desc="拖动与缩放选好范围, 所有群里这个发送者都换成新头像。" onSaved={(id) => run(faces.patchSender(s.sid, { avatar: id }), "头像已更新")}>
                {hasFace(s) ? <SenderFace s={s} size={FACE_PX} /> : <span className="block size-12 rounded-full border border-dashed border-border" />}
              </AvatarEdit>
              <div className="min-w-0">
                <p className="truncate text-base font-semibold text-foreground">{senderName(s)}</p>
                <p className="truncate text-xs text-muted-foreground">{s.alias ? `${s.sid} · 默认名 ${s.name}` : s.sid}</p>
              </div>
            </div>
            <label className="flex flex-col gap-1.5 text-xs text-muted-foreground">
              {s.agent ? "名字 (和 Agent 设置里的名字是同一个)" : `名字 (留空用默认名 ${s.name})`}
              <Input value={name} maxLength={NAME_MAX} disabled={busy} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveName()} />
            </label>
            {err && <p className="text-xs text-destructive">{err}</p>}
          </div>
        )}
        {s && (
          <DialogFooter>
            {s.avatar && (
              <Button variant="ghost" disabled={busy} onClick={() => void run(faces.patchSender(s.sid, { avatar: null }), "头像已恢复默认")}>
                头像恢复默认
              </Button>
            )}
            <Button disabled={busy} onClick={() => void saveName()}>
              保存名字
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
