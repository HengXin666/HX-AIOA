import { AGENT_KINDS, CLOUD_AGENT_PLUGIN, CTX_MENTION_PREFIX, POINT_AGENT_REPLACE, REPLACE_CHANGE_TITLE, REPLACE_KEEP, REPLACE_KEEP_TITLE, REPLACE_POLL_MS, REPLACE_RUNNING_TITLE, REPLACE_STEPS, REPLACE_STEP_COUNT, REPLACE_SUBTITLE, REPLACE_UNDO, REPLACE_WAITS, REPLACE_WAIT_LABEL, connectTargetPath, navHref, productName, replaceChanges, replaceGraceLeft, replaceLive, replaceTitle, type AgentProduct, type CtxChatBot, type CtxReplace, type ReplaceReq, type ReplaceWait } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { ctx, useFeatured } from "../../core/ctx";
import { useNow } from "../agent/gui/parts";
import { KitChips, KitNotice, KitOverlay, KitSection, KitSegment, KitSteps, kitToast } from "../kit";
import { tagsOf } from "./connect/AgentConnect";
import { TargetPick, useCloudTargets } from "./connect/ConnectTargets";

const REPLACE = "替换";
const DONE = "完成";
const PRODUCT_PICK = "你用的是哪个";
const ACCOUNT_PICK = "接哪个账号";
const NOW_TICK_MS = 30_000;
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const going = (r: CtxReplace | null) => !!r && (r.phase === "joining" || r.phase === "holding");

/**
 * 切点 ui.chat.agent.replace 的 core (#2153, 图例 2): 右键 替换为… 与管理弹层底部同一个弹窗。选产品 tag 与账号 (接入面板同一套), 写死的 保留 / 会变 两份清单,
 * 正在跑一回合时等它还是立刻换; 点替换后原地变进度 (第 n/7 步), 切换后宽限内给 撤回替换。只给接入人 (菜单那边已藏), 服务端也只认接入人。
 */
export function AgentReplace({ channel, bot, onClose }: { channel: string; bot: CtxChatBot; onClose: () => void }) {
  const id = bot.id.slice(CTX_MENTION_PREFIX.length);
  const featured = useFeatured(channel);
  const [targets, edit] = useCloudTargets();
  const [product, setProduct] = useState<AgentProduct | undefined>(bot.product);
  const [pick, setPick] = useState("");
  const [wait, setWait] = useState<ReplaceWait>("turn");
  const [st, setSt] = useState<CtxReplace | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const now = useNow(NOW_TICK_MS);
  const run = async (req: ReplaceReq, quiet = false): Promise<void> => {
    if (!quiet) setBusy(true), setErr("");
    try {
      const r = await ctx.replaceBot(channel, id, req);
      setSt(r.replace);
      if (r.replace?.phase === "failed" && r.replace.error) setErr(r.replace.error);
    } catch (e) {
      if (!quiet) setErr(errOf(e));
    } finally {
      if (!quiet) setBusy(false);
    }
  };
  // 打开时问一次: 正在替换的接着显示进度
  useEffect(() => void ctx.replaceBot(channel, id, { action: "tick" }).then((r) => replaceLive(r.replace ?? undefined) && setSt(r.replace), () => undefined), [id]);
  // 等报到 / 等这一回合时弹窗开着才问进度
  useEffect(() => {
    if (!going(st)) return;
    const a = setInterval(() => void run({ action: "tick" }, true), REPLACE_POLL_MS);
    return () => clearInterval(a);
  }, [st?.phase]);
  const family = AGENT_KINDS[bot.kind].family;
  const list = (targets ?? []).filter((t) => !(t.target.gateway === bot.target?.gateway && t.target.agentId === bot.target?.agentId));
  const target = list.find((t) => t.value === pick);
  const from = `${productName(bot.kind, bot.product ?? "other")} · ${bot.name}`;
  const to = target ? `${productName(bot.kind, product ?? "other")} · ${target.label}` : "…";
  const start = () => target && void run({ action: "start", target: target.target, ...(product ? { product } : {}), wait });
  const undo = () => void run({ action: "undo" }).then(() => kitToast.success(`${bot.name} 换回原来的账号了`));
  const picking = !st || st.phase === "failed" || st.phase === "undone";
  return (
    <KitOverlay
      open
      onClose={onClose}
      title={replaceTitle(bot.name)}
      description={REPLACE_SUBTITLE}
      size="lg"
      testId="agent-replace"
      {...(picking ? { action: { label: REPLACE, disabled: !target || busy, onClick: start } } : { footer: <Footer st={st} busy={busy} onUndo={undo} onClose={onClose} /> })}
    >
      <div className="flex min-w-0 flex-col gap-4" data-point={POINT_AGENT_REPLACE}>
        {picking ? (
          <>
            {featured && <KitChips label={PRODUCT_PICK} wrap options={tagsOf(family, featured)} value={product ?? null} onChange={(p) => p && setProduct(p)} />}
            <KitSection title={ACCOUNT_PICK}>
              <TargetPick fill list={list} value={pick} disabled={busy} edit={edit} loading={targets === null} goHref={(t) => navHref({ to: "plugin", plugin: CLOUD_AGENT_PLUGIN, ...(t ? { path: connectTargetPath(t.target) } : {}) })} onChange={(v) => (setPick(v), setErr(""))} />
            </KitSection>
            <KitNotice tone="success" title={REPLACE_KEEP_TITLE} icon={<Check />}>
              <ul className="flex flex-col gap-1" data-replace="keep">
                {REPLACE_KEEP.map((k) => (
                  <li key={k}>{k}</li>
                ))}
              </ul>
            </KitNotice>
            <KitNotice tone="warning" title={REPLACE_CHANGE_TITLE}>
              <ul className="flex flex-col gap-1" data-replace="change">
                {replaceChanges(from, to).map((k) => (
                  <li key={k}>{k}</li>
                ))}
              </ul>
            </KitNotice>
            <KitSection title={REPLACE_RUNNING_TITLE}>
              <KitSegment label={REPLACE_RUNNING_TITLE} options={REPLACE_WAITS.map((w) => ({ value: w, label: REPLACE_WAIT_LABEL[w] }))} value={wait} onChange={setWait} />
            </KitSection>
          </>
        ) : (
          <Progress st={st} now={now} />
        )}
        {err && <KitNotice tone="danger">{err}</KitNotice>}
      </div>
    </KitOverlay>
  );
}

function Progress({ st, now }: { st: CtxReplace; now: number }) {
  const label = REPLACE_STEPS[st.step - 1] ?? "";
  if (st.phase === "grace") return <KitNotice tone="primary" title={`第 ${st.step}/${REPLACE_STEP_COUNT} 步 ${label}`}>{replaceGraceLeft(st.deadline, now)}</KitNotice>;
  if (st.phase === "done") return <KitNotice tone={st.error ? "warning" : "success"} title={`第 ${REPLACE_STEP_COUNT}/${REPLACE_STEP_COUNT} 步 ${REPLACE_STEPS[REPLACE_STEP_COUNT - 1]}`}>{st.error ?? "已替换, 旧令牌已吊销"}</KitNotice>;
  return (
    <div data-replace="progress">
      <KitSteps i={st.step} n={REPLACE_STEP_COUNT} label={st.phase === "holding" && st.wait === "turn" ? `${label}: 新的已报到, 等它这一回合结束` : label} live />
    </div>
  );
}

function Footer({ st, busy, onUndo, onClose }: { st: CtxReplace | null; busy: boolean; onUndo: () => void; onClose: () => void }) {
  return (
    <>
      {st?.phase === "grace" && (
        <Button type="button" variant="ghost" disabled={busy} onClick={onUndo}>
          {REPLACE_UNDO}
        </Button>
      )}
      <Button type="button" onClick={onClose}>
        {DONE}
      </Button>
    </>
  );
}
