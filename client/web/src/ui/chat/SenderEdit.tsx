import { AGENT_NAME_MAX, CTX_MENTION_PREFIX, grantHolder, kindTitle, senderLook, type CtxChatBot, type SenderMeta } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useEffect, useState } from "react";
import { kitToast } from "../kit/feedback";
import { useFaces } from "../../app/hooks";
import { faces } from "../../core/faces";
import { faceShown, holderOfSource } from "../../core/avatar-state-model";
import { AvatarPickDialog } from "../people/AvatarPickDialog";
import { avatarState } from "../../core/avatar-state";
import { brandOf } from "../../agentgui/brands";
import { saveFace } from "../../core/face-save";
import { ctx } from "../../core/ctx";
import { agentKitFace } from "./AgentFace";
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
  const shown = faceShown(s);
  return Boolean(look.image || look.brand || look.kind === "system" || (shown && Object.keys(shown).length));
};

// Agent 认不出品牌时 KitAvatar 按 seed (来源 id) 画二次元兜底 (#757)
// 服务端统一解析的那张 (#2123, SenderMeta.shown) 有就先画
const senderFace = (s: SenderMeta): Face => lookFace(lookOf(s), undefined, faceShown(s));

export function SenderFace({ s, size }: { s: SenderMeta; size: number }) {
  if (!hasFace(s)) return null;
  return <KitAvatar face={senderFace(s)} name={senderName(s)} size={size} />;
}

/**
 * 创建者改自己接入的 Agent 的名字与头像 (#757, 对照安卓 ChatProfile 的 Agent 资料卡): 名字就地改 (rename 为真时打开就在改), 头像点开换;
 * 能不能改由服务端在读名单的 canEdit 定 (切点 agent.grant.profile), 存经 PATCH ctx-grants, 全群 @ 候选, 消息, 成员栏跟着换。
 */
export function BotEditDialog({ channel, bot, rename, onClose }: { channel: string; bot: CtxChatBot | null; rename?: boolean; onClose: () => void }) {
  const [naming, setNaming] = useState(false);
  useEffect(() => setNaming(Boolean(bot && rename)), [bot, rename]);
  const id = bot ? bot.id.slice(CTX_MENTION_PREFIX.length) : "";
  const unface = () =>
    void avatarState.setRef(grantHolder(id), null, { quiet: true }).then(
      () => kitToast.success("头像已恢复默认"),
      (e: unknown) => kitToast.error(errText(e)),
    );
  return (
    <KitOverlay
      open={bot !== null}
      onClose={onClose}
      title="名字与头像"
      description="点名字就地改, 点头像换图; 群里的 @ 候选, 消息, 成员栏都跟着换, 其它设备同步。"
      size="sm"
      footer={bot?.face.avatar ? <Button variant="ghost" onClick={unface}>头像恢复默认</Button> : undefined}
    >
      {bot && (
        <KitEntityHead
          avatar={<KitAvatarEdit face={agentKitFace(bot.face, bot.id)} name={bot.name} label="Agent 头像" size={KIT_ENTITY_FACE.card} onSave={async (img) => {
            await saveFace({ kind: "bot", channel, id }, img);
            kitToast.success("头像已更新");
          }} />}
          name={<KitInlineEdit value={bot.label} label="名称 (只在它读的群里判重名)" maxLength={AGENT_NAME_MAX} editing={naming} onEditingChange={setNaming} onSave={(v) => ctx.patchBot(channel, id, { name: v })} />}
          sub={`${kindTitle(bot.kind)} · ${bot.issuer.name} 接入`}
        />
      )}
    </KitOverlay>
  );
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
          <Button variant="ghost" disabled={busy} onClick={() => void run(avatarState.setRef(holderOfSource(s.sid), null, { quiet: true }), "头像已恢复默认")}>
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

/**
 * 主人给群里的 Agent / 系统发送者 改名与头像 (#2123, 群资料 群里的 Agent 行右键 改名与头像): 打开换头像窗口 (与设置 → 头像, 接哪个账号 同一个件),
 * 名字在窗口顶上就地改 (同 SenderEditDialog: Agent 只有一个名字, 系统发送者改别名, 留空用默认名); 头像写 avatar-state 的 grant: / src: 那一行。
 */
export function SenderFaceDialog({ sid, onClose }: { sid: string | null; onClose: () => void }) {
  useFaces();
  const s = sid ? faces.sender(sid) : undefined;
  useEffect(() => {
    if (sid && !faces.sender(sid)) void faces.refresh();
  }, [sid]);
  const rename = s ? (
    <div className="flex items-center gap-2 text-sm" data-avatar-rename="">
      <span className="shrink-0 text-muted-foreground">名字</span>
      <KitInlineEdit value={s.agent ? s.name : (s.alias ?? "")} placeholder={s.name} label={s.agent ? "名字 (和 Agent 设置里的名字是同一个)" : `名字 (留空用默认名 ${s.name})`} allowEmpty={!s.agent} maxLength={NAME_MAX} onSave={(v) => faces.patchSender(s.sid, { alias: v || null })} />
    </div>
  ) : undefined;
  return <AvatarPickDialog holder={sid ? holderOfSource(sid) : null} name={s ? senderName(s) : undefined} rename={rename} onClose={onClose} />;
}
