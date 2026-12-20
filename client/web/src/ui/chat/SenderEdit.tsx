import { senderLook, type SenderMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { useFaces } from "../../app/hooks";
import { faces } from "../../core/faces";
import { brandOf } from "../../agentgui/brands";
import { saveFace } from "../../core/face-save";
import { KIT_ENTITY_FACE, KitAvatar, KitAvatarEdit, KitEntityHead, KitInlineEdit, KitOverlay, lookFace, type Face } from "../kit";

// 主人改发送者的名字与头像 (#416, 对照安卓 Senders.kt SenderEditSheet; 资料头 KitEntityHead, 名字就地改, #535): 云 Agent 只有一个名字 (#139), 直接改; 系统发送者改的是别名, 留空用默认名
const NAME_MAX = 32;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const senderName = (s: SenderMeta) => s.alias ?? s.name;

const agentKey = (s: SenderMeta) => `${senderName(s)} ${s.name} ${s.sid}`;
// 切点 ui.sender.face (#859): 主人设的图 > Agent 品牌 > 来源图形 > 人形
const lookOf = (s: SenderMeta) => senderLook({ sid: s.sid, icon: s.icon, image: s.avatar, agent: s.agent, brand: s.agent ? brandOf(agentKey(s)) : null });
// 有图, 认得品牌或有来源图形才画; 都没有返回 null, 不分配吉祥物
export const hasFace = (s: SenderMeta) => {
  const look = lookOf(s);
  return Boolean(look.image || look.brand || look.kind === "system");
};

const senderFace = (s: SenderMeta): Face => lookFace(lookOf(s));

export function SenderFace({ s, size }: { s: SenderMeta; size: number }) {
  if (!hasFace(s)) return null;
  return <KitAvatar face={senderFace(s)} name={senderName(s)} size={size} />;
}

export function SenderEditDialog({ sid, onClose }: { sid: string | null; onClose: () => void }) {
  useFaces();
  const s = sid ? faces.sender(sid) : undefined;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!sid) return;
    setErr("");
    const cur = faces.sender(sid);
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
  return (
    <KitOverlay
      open={sid !== null}
      onClose={() => !busy && onClose()}
      title="名字与头像"
      description="点名字就地改, 点头像换图; 所有群里这个发送者都会换掉, 其它设备同步, 改名后新消息按新名字发。"
      size="sm"
      footer={
        s?.avatar ? (
          <Button variant="ghost" disabled={busy} onClick={() => void run(faces.patchSender(s.sid, { avatar: null }), "头像已恢复默认")}>
            头像恢复默认
          </Button>
        ) : undefined
      }
    >
      {!s ? (
        <p className="text-sm text-muted-foreground">这个发送者还没登记 (不是系统发送者或 Agent), 只能看。</p>
      ) : (
        <div className="flex flex-col gap-3">
          <KitEntityHead
            avatar={<KitAvatarEdit face={senderFace(s)} name={senderName(s)} label="发送者头像" size={KIT_ENTITY_FACE.card} onSave={async (img) => {
              await saveFace({ kind: "sender", sid: s.sid }, img);
              kitToast.success("头像已更新");
            }} />}
            name={<KitInlineEdit value={s.agent ? s.name : (s.alias ?? "")} placeholder={s.name} label={s.agent ? "名字 (和 Agent 设置里的名字是同一个)" : `名字 (留空用默认名 ${s.name})`} allowEmpty={!s.agent} maxLength={NAME_MAX} onSave={(v) => faces.patchSender(s.sid, { alias: v || null })} />}
            sub={s.alias ? `${s.sid} · 默认名 ${s.name}` : s.sid}
          />
          {err && <p className="text-xs text-destructive">{err}</p>}
        </div>
      )}
    </KitOverlay>
  );
}
