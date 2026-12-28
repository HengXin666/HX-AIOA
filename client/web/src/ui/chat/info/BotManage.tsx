import { REPLACE_MENU_LABEL, AGENT_KIND_CAPS, AGENT_NAME_MAX, connectPlaceOf, connectScopeHint, connectScopeOf, BRIDGE_RESET, BRIDGE_RESET_DESC, BRIDGE_RESET_DONE, BRIDGE_RESET_SUB, bridgeResetTitle, CTX_ARCHIVE, CTX_ARCHIVE_SUB, CTX_FEED, CTX_FEED_SUB, CTX_MENTION_PREFIX, kindTitle, type ConnectTarget, type CtxChatBot, type CtxGrant, type CtxGrantTarget, type CtxPerm, type TopicAgentRelease } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@hx/ui/ui/dropdown-menu";
import { Switch } from "@hx/ui/ui/switch";
import { ArrowLeftRight } from "lucide-react";
import { useEffect, useState } from "react";
import { caQuota, caWorkspace } from "../../../core/cloud-agent";
import { caRegistry } from "../../../core/ca-registry";
import { ctx, useCtxGrants } from "../../../core/ctx";
import { useProjects } from "../../../core/projects";
import { turnTime } from "../MsgCard";
import { RELEASE_HINT, RELEASE_LABEL } from "../topic/CloseAgents";
import { KIT_ENTITY_FACE, KitAvatarEdit, KitChips, KitConfirm, KitEntityHead, KitInlineEdit, KitNotice, KitOverlay, KitRow, KitRowGroup, KitSection, kitToast } from "../../kit";
import { saveFace } from "../../../core/face-save";
import { agentKitFace } from "../AgentFace";
import { HxoaGrantSection } from "../../cloudagent/HxoaLink";
import { scopeChoicesOf, scopePickOf, SCOPE_SAVED, type ScopePick, archiveOn, feedOn, PERM_PRESET_CHOICES, permChoicesOf, permsError, permsLogRows, permsPatch, PERMS_LOG_EMPTY, PERMS_ROOT_NOTE, PERMS_SAVED, presetDraft, samePermSet, tweakDraft, type PermsDraft, SWITCH_ON, TARGET_AUTO, targetFallback, targetNameOf, targetNamesOf, targetOptionLabel, targetOptionsOf, targetQuota, targetValueOf, type TargetNames } from "./model";

// 群资料与服务端同一个接口 (#641): 网关与 Agent 一次读完就复用, 读不到返回空表由弹层写 id
type Targets = { names: TargetNames; options: ConnectTarget[] };
let cached: Targets | null = null;
let pending: Promise<Targets> | null = null;
function loadTargets(): Promise<Targets> {
  if (cached) return Promise.resolve(cached);
  pending ??= (async () => {
    const gws = await caRegistry().catch(() => []);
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

/**
 * 我接入的 Agent 的管理弹层 (#641): 接的账号可改 (改目标视为重置会话), 回复归档与回复按信息流展示 (#710) 两个开关乐观更新, 失败回滚。
 * 群资料行与消息头像 (#1252, 点头像直接进设置) 打开的是同一个; 名称在页头就地改 (同 BotEditDialog, 服务端 canEdit 定能不能改)。
 */
// onReplace (#2153): 底部 替换为… 入口, 关掉本弹层再开替换弹窗 (不叠第二层)
export function BotManage({ channel, bot, onClose, onReplace }: { channel: string; bot: CtxChatBot; onClose: () => void; onReplace?: () => void }) {
  const { names, options } = useTargets();
  const grant = useCtxGrants()?.find((g) => `${CTX_MENTION_PREFIX}${g.id}` === bot.id);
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
          {onReplace && bot.target && (
            <Button type="button" variant="ghost" onClick={() => (onClose(), onReplace())} data-bot-replace="">
              <ArrowLeftRight />
              {REPLACE_MENU_LABEL}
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
        name={bot.canEdit ? <KitInlineEdit value={bot.label} label="名称 (只在它读的群里判重名)" maxLength={AGENT_NAME_MAX} onSave={(v) => ctx.patchBot(channel, id, { name: v })} /> : bot.name}
        sub="点头像看大图并更换, 长按直接换; 全群看到同一张"
      />
      <KitRowGroup empty={false}>
        {AGENT_KIND_CAPS[bot.kind].bridged && (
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
        {AGENT_KIND_CAPS[bot.kind].bridged && (
          <KitRow size="sm" lines={2} title={CTX_ARCHIVE} sub={CTX_ARCHIVE_SUB} actions={<Switch size="sm" className={SWITCH_ON} aria-label={CTX_ARCHIVE} checked={on} onCheckedChange={flip} />} />
        )}
        {AGENT_KIND_CAPS[bot.kind].bridged && (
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
      {grant && <BotScope grant={grant} channel={channel} />}
      {grant && AGENT_KIND_CAPS[grant.kind].workspace && <HxoaGrantSection grantId={grant.id} />}
      {grant && <BotPerms grant={grant} issuer={bot.issuer} />}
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

/** 范围编辑 (#1212): 只有颁发人看得到; 只列这个群所在的层级, 选本工作区时出警告条; 令牌不换, 服务端拒收的原因原样写在下面。 */
function BotScope({ grant, channel }: { grant: CtxGrant; channel: string }) {
  const { view } = useProjects();
  const place = connectPlaceOf(view, channel);
  const [draft, setDraft] = useState<ScopePick>(scopePickOf(grant.scope));
  const [fail, setFail] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDraft(scopePickOf(grant.scope));
    setFail(null);
  }, [grant.scope]);
  const choices = scopeChoicesOf(place);
  if (choices.length < 2) return null;
  const dirty = draft !== scopePickOf(grant.scope);
  const hint = dirty ? connectScopeHint(draft, place) : null;
  const save = async () => {
    setSaving(true);
    setFail(null);
    try {
      await ctx.patchGrant(grant.id, { scope: connectScopeOf(draft, channel, place) });
      kitToast.success(SCOPE_SAVED);
    } catch (e) {
      setFail(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <KitSection title="范围" summary="它能在哪些群被 @ 与读消息; 只能选你看得到的层级, 令牌不换">
      <KitChips label="范围" options={choices} value={draft} onChange={(v) => v && (setDraft(v), setFail(null))} />
      {hint && <KitNotice tone={hint.warn ? "warning" : "muted"}>{hint.text}</KitNotice>}
      {fail && <KitNotice tone="danger">{fail}</KitNotice>}
      <span className="flex gap-1.5">
        <Button type="button" size="sm" disabled={!dirty || saving} onClick={() => void save()} data-scope-save="">
          {saving ? "保存中" : "保存范围"}
        </Button>
        {dirty && (
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={() => (setDraft(scopePickOf(grant.scope)), setFail(null))}>
            还原
          </Button>
        )}
      </span>
    </KitSection>
  );
}

/** 权限编辑与变更记录 (#882): 只有颁发人看得到 (令牌在自己的颁发列表里); 勾选按种类允许集, 空的不让存, 服务端拒收的原因原样写在下面。 */
function BotPerms({ grant, issuer }: { grant: CtxGrant; issuer: CtxChatBot["issuer"] }) {
  const wasRoot = grant.root === true;
  const [draft, setDraft] = useState<PermsDraft>({ perms: grant.perms, root: wasRoot });
  const [fail, setFail] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setDraft({ perms: grant.perms, root: grant.root === true });
    setFail(null);
  }, [grant.perms, grant.root]);
  const invalid = permsError(grant.kind, draft.perms);
  const dirty = draft.root !== wasRoot || !samePermSet(draft.perms, grant.perms);
  const reset = () => (setDraft({ perms: grant.perms, root: wasRoot }), setFail(null));
  const save = async () => {
    setSaving(true);
    setFail(null);
    try {
      await ctx.patchGrant(grant.id, permsPatch(draft, wasRoot));
      kitToast.success(PERMS_SAVED);
    } catch (e) {
      setFail(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const now = Date.now();
  const rows = permsLogRows(grant.permsLog ?? [], { [issuer.id]: issuer.name });
  return (
    <>
      <KitSection title="权限" summary="只能在这种 Agent 能拿的范围里勾; 密钥不换, 它下一次请求起按新权限">
        <span className="flex flex-wrap items-center gap-1.5" data-perm-presets="">
          <span className="text-xs text-muted-foreground">一键套用</span>
          {PERM_PRESET_CHOICES.map((c) => (
            <Button key={c.id} type="button" size="sm" variant={c.id === "root" && draft.root ? "default" : "outline"} title={c.line} data-perm-preset={c.id} onClick={() => (setDraft(presetDraft(grant.kind, draft, c.id)), setFail(null))}>
              {c.label}
            </Button>
          ))}
        </span>
        <KitChips label="权限" multiple wrap options={permChoicesOf(grant.kind)} value={draft.perms} onChange={(v) => (setDraft(tweakDraft(v)), setFail(null))} />
        {draft.root && <KitNotice tone="primary">{PERMS_ROOT_NOTE}</KitNotice>}
        {(invalid ?? fail) && <KitNotice tone="danger">{invalid ?? fail}</KitNotice>}
        <span className="flex gap-1.5">
          <Button type="button" size="sm" disabled={!dirty || !!invalid || saving} onClick={() => void save()} data-perms-save="">
            {saving ? "保存中" : "保存权限"}
          </Button>
          {dirty && (
            <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={reset}>
              还原
            </Button>
          )}
        </span>
      </KitSection>
      <KitSection title="权限变更记录">
        <KitRowGroup empty={PERMS_LOG_EMPTY}>
          {rows.map((r) => (
            <KitRow key={r.key} size="sm" lines={2} title={`${r.from} → ${r.to}`} sub={`${r.who} · ${turnTime(r.at, now)}`} />
          ))}
        </KitRowGroup>
      </KitSection>
    </>
  );
}
