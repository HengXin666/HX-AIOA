import { agentAccess, PATH_CHAT_AGENT_PROMPT, PATH_CHAT_AGENT_ROTATE, type AccessFix, type AccessIssue, type ChatAgent, type OnboardResult } from "@hx-aioa/protocol";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { CopyField } from "@hx/ui/ui/copy-field";
import { CheckCircle2, Info, KeyRound, OctagonAlert, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { api, fill } from "../../../core/auth";
import { oneTime } from "../../../core/onboard-cache";
import { TaskHint } from "../../agent/TaskHint";
import { AccessSteps } from "./AccessSteps";

const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
const ICON = { error: OctagonAlert, warning: TriangleAlert, info: Info } as const;
const VARIANT = { error: "destructive", warning: "warning", info: "info" } as const;
const FIX_TEXT: Record<AccessFix, string> = { prompt: "复制接入语", rotate: "重新接入", settings: "去设置", wait: "" };
const PROMPT_MAX_H = 200;
const KEY_PEEK = 4;

function useOneTime(sourceId: string, keyId: string) {
  return useSyncExternalStore(oneTime.on, () => oneTime.get(sourceId, keyId));
}

/** 接入页 (#201): 步骤与状态, 中间态提醒, 只显示一次的接入语, 更新用接入语, 重新接入。 */
export function AccessPanel({ channel, a, listening, now, onSettings }: { channel: string; a: ChatAgent; listening: boolean; now: number; onSettings: () => void }) {
  const acc = agentAccess(a, now, listening, channel);
  const fresh = useOneTime(a.sourceId, a.keyId);
  const [update, setUpdate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const reported = acc.steps[2]!.state === "done";

  // 用新密钥报到后一次性接入语就没用了, 不在本机多留
  useEffect(() => {
    if (fresh && reported) oneTime.drop(a.sourceId);
  }, [fresh, reported, a.sourceId]);

  const loadUpdate = () => void api<{ prompt: string }>(fill(PATH_CHAT_AGENT_PROMPT, channel, a.keyId)).then((r) => setUpdate(r.prompt), err);
  const rotate = async () => {
    setBusy(true);
    try {
      const r = await api<OnboardResult>(fill(PATH_CHAT_AGENT_ROTATE, channel, a.keyId), { method: "POST" });
      // 先存再等群资料同步: 页面按来源找 Agent, keyId 换了也不会关
      oneTime.put(a.sourceId, r);
      setUpdate(null);
      toast.success("旧密钥已作废, 新接入语已生成");
    } catch (e) {
      err(e);
    } finally {
      setBusy(false);
    }
  };
  // 旧密钥已作废又没有新接入语时, 更新用接入语 (不含密钥) 救不回来, 只能再换一把
  const fixOf = (i: AccessIssue): AccessFix | undefined => (i.key === "revoked" && !fresh ? "rotate" : i.fix);
  const fix = (i: AccessIssue) => {
    const f = fixOf(i);
    if (f === "settings") return onSettings();
    if (f === "rotate") setAsk(true);
    else if (f === "prompt" && !fresh) loadUpdate();
    document.getElementById("agent-deliver")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  return (
    <div className="flex flex-col gap-4">
      <AccessSteps steps={acc.steps} now={now} />
      {acc.level === "ok" ? (
        <Alert variant="success">
          <CheckCircle2 />
          <AlertTitle>接入正常</AlertTitle>
          <AlertDescription>{listening ? "它正在监听本群。" : "密钥, 报到与运行都对得上。"}</AlertDescription>
        </Alert>
      ) : (
        acc.issues.map((i) => {
          const Icon = ICON[i.level];
          const f = fixOf(i);
          const label = f && (f !== "prompt" || !fresh) ? FIX_TEXT[f] : "";
          return (
            <Alert key={i.key} variant={VARIANT[i.level]}>
              <Icon />
              <AlertTitle>{i.title}</AlertTitle>
              <AlertDescription>{i.detail}</AlertDescription>
              {label && (
                <AlertAction>
                  <Button size="xs" variant="outline" onClick={() => fix(i)}>
                    {label}
                  </Button>
                </AlertAction>
              )}
            </Alert>
          );
        })
      )}

      <section id="agent-deliver" className="flex flex-col gap-3 rounded-xl border border-border bg-card/40 p-3">
        <h4 className="flex items-center gap-2 text-sm font-medium text-foreground">
          <KeyRound className="size-4 text-muted-foreground" />
          接入语
        </h4>
        {fresh ? (
          <>
            <p className="text-xs text-muted-foreground">新密钥只在这里显示; 本标签页内关掉弹窗或刷新都还在, Agent 用它报到后自动清掉。把整段接入语原样发给 Agent。</p>
            <TaskHint prompt={fresh.prompt} />
            <CopyField label="接入语 (含密钥)" value={fresh.prompt} multiline maxHeight={PROMPT_MAX_H} onCopy={() => toast.success("接入语已复制")} />
            <CopyField label="密钥" value={fresh.key} masked maskPeek={KEY_PEEK} mono onCopy={() => toast.success("密钥已复制")} />
            <Button size="sm" variant="ghost" className="self-start" onClick={() => oneTime.drop(a.sourceId)}>
              已发给它, 不再显示
            </Button>
          </>
        ) : update ? (
          <>
            <p className="text-xs text-muted-foreground">更新用接入语, 不含密钥: 给已经拿着当前密钥的 Agent。它没有密钥 (或密钥丢了) 就只能重新接入。</p>
            <TaskHint prompt={update} />
            <CopyField label="接入语 (不含密钥)" value={update} multiline maxHeight={PROMPT_MAX_H} onCopy={() => toast.success("接入语已复制")} />
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">密钥只在生成时显示一次。Agent 已有密钥时复制更新用接入语; 没有就重新接入换一把。</p>
            <Button size="sm" variant="outline" onClick={loadUpdate}>
              复制接入语 (不含密钥)
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            重新接入: 旧密钥立刻作废, 发一把新密钥; 历史消息, 名字和设置都不变。
            {a.rotated ? ` 上次重新接入 ${new Date(a.rotated).toLocaleString("zh-CN", { hour12: false })}。` : ""}
          </p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsk(true)}>
            <RefreshCw className={busy ? "motion-safe:animate-spin" : ""} />
            {busy ? "正在生成..." : "重新接入"}
          </Button>
        </div>
      </section>
      <ConfirmDialog
        open={ask}
        onOpenChange={setAsk}
        title={`重新接入 ${a.name}?`}
        description="旧密钥立即作废, 它在新接入语发过去之前都连不上。新接入语会留在这个窗口里, 关掉也能回来复制。"
        confirmLabel="作废并生成"
        tone="destructive"
        onConfirm={rotate}
      />
    </div>
  );
}
