import { AGENT_FAMILY_LABEL, AGENT_FAMILY_LINE, AGENT_KINDS, CLOUD_MODE_TAB, CTX_PRODUCT_DEFAULT, PATH_CHAT_AGENTS, kindTitle, type AgentKind, type CtxProduct, type OnboardResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { RadioGroup, RadioGroupCard } from "@hx/ui/ui/radio-group";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, fill } from "../../../core/auth";
import { ctx } from "../../../core/ctx";
import { oneTime } from "../../../core/onboard-cache";
import { KitNotice, KitTabs } from "../../kit";
import { ProductPicker } from "../../me/ctx/CtxProduct";
import { PRODUCT_INFO } from "../../me/ctx/ctx-model";
import { kindOf, pollBody, tokenRequest, type CloudTab, type Family } from "./connect-model";
import { NAME_MAX, PollForm, usePollDraft } from "./PollForm";

const keep = (e: Event) => e.preventDefault();
const FAMILIES: Family[] = ["local", "cloud"];
const TABS: CloudTab[] = ["user", "poll"];
type Done = { kind: AgentKind; name: string; line: string };

/** 群里接入 Agent (#534): 输入卡 + 菜单打开; 先选本地 / 云, 云 Agent 两个 tab; 生成后只给一句话接入。 */
// initial: 打开时先停在哪 (截图入口用)
export function AgentConnect({ channel, open, onClose, canPoll, initial }: { channel: string; open: boolean; onClose: () => void; canPoll: boolean; initial?: { family: Family; tab: CloudTab } }) {
  const [family, setFamily] = useState<Family>(initial?.family ?? "local");
  const [tab, setTab] = useState<CloudTab>(initial?.tab ?? "user");
  const [product, setProduct] = useState<CtxProduct>(CTX_PRODUCT_DEFAULT);
  const [name, setName] = useState("");
  const [poll, setPoll, clearPoll] = usePollDraft(channel);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  useEffect(() => {
    if (open) setDone(null);
  }, [open]);
  const kind = kindOf(family, tab);
  const who = kind === "cloud-poll" ? poll.name : name;
  const blocked = kind === "cloud-poll" && !canPoll;
  const pick = (p: CtxProduct) => {
    if (!name || Object.values(PRODUCT_INFO).some((i) => i.title === name)) setName(p === "other" ? "" : PRODUCT_INFO[p].title);
    setProduct(p);
  };
  const create = async () => {
    setBusy(true);
    try {
      if (kind === "cloud-poll") {
        const r = await api<OnboardResult>(fill(PATH_CHAT_AGENTS, channel), { method: "POST", body: JSON.stringify(pollBody(channel, poll)) });
        oneTime.put(r.agent.sourceId, r);
        clearPoll();
        setDone({ kind, name: r.agent.name, line: r.prompt });
      } else {
        const r = await ctx.issue(tokenRequest(kind, channel, name, product));
        setDone({ kind, name: r.grant.name, line: r.prompt });
        setName("");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const nameField = (
    <label className="flex flex-col gap-1 text-sm font-medium">
      叫什么
      <Input value={name} maxLength={NAME_MAX} placeholder="在群里显示的名字" onChange={(e) => setName(e.target.value)} />
    </label>
  );
  const tabBody = (t: CloudTab) => (
    <div className="flex flex-col gap-3 pt-2" data-connect-tab={t}>
      <p className="text-sm text-muted-foreground">{AGENT_KINDS[kindOf("cloud", t)].line}</p>
      {t === "user" ? nameField : canPoll ? <PollForm d={poll} set={setPoll} /> : <KitNotice tone="muted">只有群主能接入定时巡群的云 Agent, 它用群密钥读写本群。</KitNotice>}
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent onInteractOutside={keep} onPointerDownOutside={keep} onEscapeKeyDown={keep} className="flex max-h-[90dvh] flex-col sm:max-w-2xl" data-agent-connect="">
        {done ? (
          <>
            <DialogHeader>
              <DialogTitle>已生成: {done.name}</DialogTitle>
              <DialogDescription>把这一句原样发给它, 它会打开网页指引, 照着把自己配置成{kindTitle(done.kind)}。里面带着凭据, 只显示这一次。</DialogDescription>
            </DialogHeader>
            <CopyField label="一句话接入" value={done.line} multiline onCopy={() => toast.success("已复制")} data-connect-line="" />
            <DialogFooter>
              <Button onClick={onClose}>我已复制, 关闭</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>接入 Agent</DialogTitle>
              <DialogDescription>接入后它能用我们的命令行, 只能读写这个群。</DialogDescription>
            </DialogHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
              <RadioGroup value={family} onValueChange={(v) => setFamily(v as Family)} className="grid grid-cols-2 gap-2">
                {FAMILIES.map((f) => (
                  <RadioGroupCard key={f} value={f} title={AGENT_FAMILY_LABEL[f]} description={AGENT_FAMILY_LINE[f]} data-connect-family={f} />
                ))}
              </RadioGroup>
              {family === "local" ? (
                <div className="flex flex-col gap-3" data-connect-tab="local">
                  <p className="text-sm text-muted-foreground">{AGENT_KINDS.local.line}</p>
                  <ProductPicker value={product} onChange={pick} />
                  {nameField}
                </div>
              ) : (
                <KitTabs value={tab} onChange={(v) => setTab(v as CloudTab)} items={TABS.map((t) => ({ id: t, title: CLOUD_MODE_TAB[t], content: tabBody(t) }))} />
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={onClose}>
                稍后再说
              </Button>
              <Button disabled={!who.trim() || busy || blocked} onClick={() => void create()} data-connect-create="">
                {busy ? "正在生成..." : "生成一句话接入"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
