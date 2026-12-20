import { BRIDGE_RESET, BRIDGE_RESET_DESC, BRIDGE_RESET_DONE, BRIDGE_RESET_SUB, bridgeResetTitle, CTX_ARCHIVE, CTX_ARCHIVE_SUB, CTX_FEED, CTX_FEED_SUB, CTX_MENTION_PREFIX, kindTitle, type ConnectTarget, type CtxChatBot, type CtxGrantTarget, type TopicAgentRelease } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@hx/ui/ui/dropdown-menu";
import { Switch } from "@hx/ui/ui/switch";
import { useEffect, useState } from "react";
import { caGateways, caQuota, caWorkspace } from "../../../core/cloud-agent";
import { ctx } from "../../../core/ctx";
import { RELEASE_HINT, RELEASE_LABEL } from "../topic/CloseAgents";
import { KIT_ENTITY_FACE, KitAvatarEdit, KitConfirm, KitEntityHead, KitOverlay, KitRow, KitRowGroup, kitToast } from "../../kit";
import { saveFace } from "../../../core/face-save";
import { agentKitFace } from "../AgentFace";
import { archiveOn, feedOn, SWITCH_ON, TARGET_AUTO, targetFallback, targetNameOf, targetNamesOf, targetOptionLabel, targetOptionsOf, targetQuota, targetValueOf, type TargetNames } from "./model";

// 群资料与服务端同一个接口 (#641): 网关与 Agent 一次读完就复用, 读不到返回空表由弹层写 id
type Targets = { names: TargetNames; options: ConnectTarget[] };
let cached: Targets | null = null;
let pending: Promise<Targets> | null = null;
function loadTargets(): Promise<Targets> {
  if (cached) return Promise.resolve(cached);
  pending ??= (async () => {
    const gws = await caGateways().catch(() => []);
    const list = await Promise.all(
      gws.map(async (g) => {
        const [ws, quota] = await Promise.all([caWorkspace(g.id).catch(() => null), caQuota(g.id).catch(() => null)]);
        const agents = (ws?.agents ?? []).map((a) => ({ ...a, quota: targetQuota(quota?.accounts ?? [], a.accountId) }));
        return { id: g.id, name: g.name, agents };
      }),
    );
    const loaded = { names: targetNamesOf(list), options: targetOptionsOf(list) };
    cached = loaded;
    return loaded;
  })();
  return pending;
}

function useTargets(enabled = true): Targets {
  const [targets, setTargets] = useState<Targets>(() => cached ?? { names: {}, options: [] });
  useEffect(() => {
    if (!enabled) return;
    let on = true;
    void loadTargets().then(
      (t) => on && setTargets(t),
      () => undefined,
    );
    return () => {
      on = false;
    };
  }, [enabled]);
  return targets;
}

/** 行下次行的 "网关 / Agent" 名字; 还没读到或读不到时是空表。 */
export function useTargetNames(enabled = true): TargetNames {
  return useTargets(enabled).names;
}

/** 群资料里我接入的 Agent 的管理弹层 (#641): 接的账号可改 (改目标视为重置会话), 回复归档与回复按信息流展示 (#710) 两个开关乐观更新, 失败回滚。 */
export function BotManage({ channel, bot, onClose }: { channel: string; bot: CtxChatBot; onClose: () => void }) {
  const { names, options } = useTargets();
  const [target, setTarget] = useState<CtxGrantTarget | undefined>(bot.target);
  const [ask, setAsk] = useState<CtxGrantTarget | null | undefined>(undefined);
  const [on, setOn] = useState(archiveOn(bot));
  const [feed, setFeed] = useState(feedOn(bot));
  const [resetting, setResetting] = useState(false);
  useEffect(() => {
    setTarget(bot.target);
    setOn(archiveOn(bot));
    setFeed(feedOn(bot));
  }, [bot]);
  const id = bot.id.slice(CTX_MENTION_PREFIX.length);
  const release = (a: TopicAgentRelease) =>
    ctx.releaseBot(channel, id, a).then(
      () => (kitToast.success(a === "room" ? `${bot.name} 回到群里了` : `已删除 ${bot.name}`), a === "revoke" && onClose()),
      (e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e)),
    );
  const flipper = (set: (v: boolean) => void, key: "archive" | "feed") => (v: boolean) => {
    set(v);
    void ctx.patchBot(channel, id, { [key]: v }).catch((e: unknown) => {
      set(!v);
      kitToast.error(e instanceof Error ? e.message : String(e));
    });
  };
  const flip = flipper(setOn, "archive");
  const flipFeed = flipper(setFeed, "feed");
  const apply = (next: CtxGrantTarget | undefined) => {
    const prev = target;
    setTarget(next);
    void ctx.patchBot(channel, id, { target: next ?? null }).catch((e: unknown) => {
      setTarget(prev);
      kitToast.error(e instanceof Error ? e.message : String(e));
    });
  };
  const unface = () =>
    void ctx.patchBot(channel, id, { avatar: null }).then(
      () => kitToast.success("头像已恢复默认"),
      (e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e)),
    );
  const pick = (v: string) => {
    const next = v === TARGET_AUTO ? undefined : options.find((o) => o.value === v)?.target;
    if (v !== TARGET_AUTO && !next) return;
    if ((v === TARGET_AUTO ? TARGET_AUTO : v) === targetValueOf(target)) return;
    setAsk(next ?? null);
  };
  return (
    <>
    <KitOverlay
      open
      onClose={onClose}
      title={`管理${bot.name}`}
      description={`${kindTitle(bot.kind)} · ${bot.issuer.name} 接入`}
      footer={
        <>
          {bot.face.avatar && (
            <Button type="button" variant="ghost" onClick={unface}>
              头像恢复默认
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            完成
          </Button>
        </>
      }
    >
      {/* 头像 (#711): 接入人点头像换图, 全群 @ 候选, 消息, 成员栏同一张; 没设时是产品图标 */}
      <KitEntityHead
        avatar={
          <KitAvatarEdit
            face={agentKitFace(bot.face, bot.id)}
            name={bot.name}
            label="Agent 头像"
            size={KIT_ENTITY_FACE.card}
            badge
            onSave={async (img) => {
              await saveFace({ kind: "bot", channel, id }, img);
              kitToast.success("头像已更新");
            }}
          />
        }
        name={bot.name}
        sub="点头像看大图并更换, 长按直接换; 全群看到同一张"
      />
      <KitRowGroup empty={false}>
        {bot.kind === "cloud-user" && (
          <KitRow
            size="sm"
            lines={2}
            title="接的账号"
            sub="群里交给它的事发到这个账号的对话; 改目标会重置它的会话"
            value={target ? (targetNameOf(target, names) ?? targetFallback(target)) : TARGET_AUTO}
            menu={
              <>
                <DropdownMenuLabel>接的账号</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={targetValueOf(target)} onValueChange={pick}>
                  <DropdownMenuRadioItem value={TARGET_AUTO}>{TARGET_AUTO}</DropdownMenuRadioItem>
                  {options.map((o) => (
                    <DropdownMenuRadioItem key={o.value} value={o.value}>
                      {targetOptionLabel(o)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </>
            }
          />
        )}
        {bot.kind === "cloud-user" && (
          <KitRow size="sm" lines={2} title={CTX_ARCHIVE} sub={CTX_ARCHIVE_SUB} actions={<Switch size="sm" className={SWITCH_ON} aria-label={CTX_ARCHIVE} checked={on} onCheckedChange={flip} />} />
        )}
        {bot.kind === "cloud-user" && (
          <KitRow size="sm" lines={2} title={CTX_FEED} sub={CTX_FEED_SUB} actions={<Switch size="sm" className={SWITCH_ON} aria-label={CTX_FEED} checked={feed} onCheckedChange={flipFeed} />} />
        )}
        {/* 接在议题里的 (#881): 议题结了以后回到群里或删除; 议题还在进行中时服务端拒绝并说原因 */}
        {bot.topic !== undefined && (
          <KitRow
            size="sm"
            lines={2}
            title={`接在议题 #${bot.topic}`}
            sub={RELEASE_HINT}
            actions={
              <span className="flex gap-1.5">
                <Button type="button" size="sm" variant="outline" onClick={() => void release("room")} data-release="room">
                  {RELEASE_LABEL.room}
                </Button>
                <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => void release("revoke")} data-release="revoke">
                  删除
                </Button>
              </span>
            }
          />
        )}
        {/* 桥接 Agent 重置 (#811): 新开对话重发接入语, 旧对话保留 */}
        {bot.mode === "bridge" && !!target?.accountId && (
          <KitRow
            size="sm"
            lines={2}
            title={BRIDGE_RESET}
            sub={BRIDGE_RESET_SUB}
            actions={
              <Button type="button" size="sm" variant="outline" onClick={() => setResetting(true)}>
                {BRIDGE_RESET}
              </Button>
            }
          />
        )}
      </KitRowGroup>
    </KitOverlay>
    <KitConfirm
      open={resetting}
      onOpenChange={setResetting}
      title={bridgeResetTitle(bot.name)}
      description={BRIDGE_RESET_DESC}
      action={BRIDGE_RESET}
      onConfirm={async () => {
        const g = await ctx.resetBot(channel, id);
        if (g.target) setTarget(g.target);
        setResetting(false);
        kitToast.success(BRIDGE_RESET_DONE);
      }}
    />
    <KitConfirm
      open={ask !== undefined}
      onOpenChange={(open) => !open && setAsk(undefined)}
      title={`重置 ${bot.name} 的会话?`}
      description="下一句活会发到新选的账号的新对话; 旧对话保留, 不再继续。"
      action="重置"
      danger
      onConfirm={() => {
        const next = ask === null ? undefined : ask;
        setAsk(undefined);
        apply(next);
      }}
    />
    </>
  );
}
