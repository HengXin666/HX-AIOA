import { CONNECT_ADVANCED, CONNECT_WORKSPACE, CONNECT_WORKSPACE_NOTE, CONNECT_WORKSPACE_OFFLINE, AGENT_NAME_MAX, agentNameError, connectChoiceText, connectOptionsOf, connectScopeHint, connectSummary, connectValues, type AgentKind, type AgentProduct, type ConnectOption, type ConnectValues, type ConnectPlace, type ConnectWorkspace as WorkspaceState } from "@hx-aioa/protocol";
import { PATH_KEYS, PATH_MESSAGES, type KeyCreated, type KeyInfo } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { KeyRound, RefreshCw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../../core/auth";
import { KitChips, KitConfirm, KitFold, KitLoading, KitNotice, KitRow, KitRowGroup, KitSegment } from "../../kit";
import { KitCopy } from "../../kit/feedback";
import { NAME_LABEL } from "./connect-model";

function OptionPick({ o, value, disabled, onChange }: { o: ConnectOption; value: string[]; disabled: boolean; onChange: (v: string[]) => void }) {
  const options = o.choices.map((c) => ({ value: c.value, label: connectChoiceText(c), disabled }));
  return (
    <div className="flex flex-col gap-1.5" data-connect-option={o.id}>
      <p className="text-xs text-muted-foreground">{o.label}</p>
      {o.multi ? (
        <KitChips label={o.label} multiple wrap options={options} value={value} onChange={(v) => v.length && onChange(v)} />
      ) : o.wrap ? (
        <KitChips label={o.label} wrap options={options} value={value[0] ?? null} onChange={(v) => v && onChange([v])} />
      ) : (
        <KitSegment label={o.label} options={options} value={value[0] ?? null} onChange={(v) => onChange([v])} />
      )}
    </div>
  );
}

/** 范围选了域, 项目或工作区时下面一句后果 (#723 评审): 本工作区画成警告条, 其余是小字说明; 同安卓 ScopeHint。 */
function ScopeHint({ pick, place }: { pick?: string; place: ConnectPlace }) {
  const h = connectScopeHint(pick, place);
  if (!h) return null;
  return h.warn ? <KitNotice tone="warning">{h.text}</KitNotice> : <p className="text-xs text-muted-foreground" data-connect-scope-hint="">{h.text}</p>;
}

type SettingsProps = { kind: AgentKind; product?: AgentProduct; workspace?: boolean; place?: ConnectPlace; afterName?: ReactNode; name: string; taken: readonly string[]; values: ConnectValues; disabled: boolean; onName: (v: string) => void; onValues: (v: ConnectValues) => void };

/** 接入弹窗的名称与默认收起的高级设置 (#586): 名称与群里已有的 Agent (taken) 重名时就地提示; afterName 紧贴名称下面 (同时接入工作区那一行, 不随产品与开关挪位, #630), 高级设置一律在它下面; 项目照协议 connectOptionsOf 画 (接工作区时少几项, 一项不剩就不出折叠段), 与安卓 ConnectSettings 同一张表。 */
export function ConnectSettings({ kind, product, workspace = false, place = {}, afterName, name, taken, values, disabled, onName, onValues }: SettingsProps) {
  const all = connectValues(kind, values);
  const error = agentNameError(name, taken);
  const options = connectOptionsOf(kind, product, workspace, place);
  return (
    <div className="flex flex-col gap-3" data-connect-settings="">
      <Field label={NAME_LABEL} error={error || undefined}>
        <Input value={name} maxLength={AGENT_NAME_MAX * 2} disabled={disabled} onChange={(e) => onName(e.target.value)} aria-invalid={!!error} data-connect-name="" />
      </Field>
      {afterName}
      {options.length > 0 && (
        <KitFold title={CONNECT_ADVANCED} summary={connectSummary(kind, values, product, workspace, place)}>
          <div className="flex flex-col gap-3" data-connect-advanced="">
            {/* 权限一项是切点 ui.ctx.grant.perms (#892 盲审): 照协议 CTX_PERM_LABEL 勾, "可自助接入群" 默认不勾 */}
            {options.map((o) => (
              <div key={o.id} className="flex flex-col gap-1.5">
                <OptionPick o={o} value={all[o.id]} disabled={disabled} onChange={(v) => onValues({ ...values, [o.id]: v })} />
                {o.id === "scope" && <ScopeHint pick={all.scope?.[0]} place={place} />}
              </div>
            ))}
          </div>
        </KitFold>
      )}
    </div>
  );
}

/** 切点 ui.connect.workspace (#612 P8, 同安卓 ConnectWorkspaceRow): 群有映射时 "同时接入工作区" 开关, 说明一句话给两份登录; 映射离线时下面一条警告。 */
// report: 接入后有工作区项没接上时的逐项说明 (#926), 降级不算失败, 用警示条
export function ConnectWorkspace({ state, on, disabled, report, onChange }: { state: WorkspaceState; on: boolean; disabled: boolean; report?: string; onChange: (on: boolean) => void }) {
  return (
    <div className="flex flex-col gap-2" data-connect-workspace={state}>
      <KitRowGroup>
        <KitRow size="sm" title={CONNECT_WORKSPACE} sub={CONNECT_WORKSPACE_NOTE} lines={2} actions={<Switch size="sm" aria-label={CONNECT_WORKSPACE} checked={on} disabled={disabled} onCheckedChange={onChange} />} />
      </KitRowGroup>
      {on && state === "offline" && <KitNotice tone="warning">{CONNECT_WORKSPACE_OFFLINE}</KitNotice>}
      {report && <KitNotice tone="warning">{report}</KitNotice>}
    </div>
  );
}

// 消息推送 (#745, 切点 ui.connect.push 的 core:): 复用接入 key (只给 messages:send) 与 POST /api/v1/messages, 每个账号只留名为 消息推送 的一把
const PUSH_NAME = "消息推送";
const PUSH_SCOPE = "messages:send";
const PUSH_MASK = "••••••••••••••••";
const isPush = (k: KeyInfo) => k.name === PUSH_NAME && k.scopes.length === 1 && k.scopes[0] === PUSH_SCOPE;
const pushExample = (key: string) => `curl -X POST ${location.origin}${PATH_MESSAGES} \\\n  -H "Authorization: Bearer ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"title":"备份","text":"备份完成"}'`;

/** 消息推送一块: 一把推送凭据, 生成后明文只在这一次 (打码, 可显示可复制), 之后只剩前缀; 重新生成先吊销旧的; 下面是调用示例。 */
export function PushKey() {
  const [keys, setKeys] = useState<KeyInfo[] | null>(null);
  const [plain, setPlain] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState("");
  const load = () => api<{ keys: KeyInfo[] }>(PATH_KEYS).then((r) => setKeys((r?.keys ?? []).filter(isPush)), (e: Error) => (setKeys([]), setErr(e.message)));
  useEffect(() => void load(), []);
  const cur = keys?.[0];
  const make = async () => {
    setBusy(true);
    setErr("");
    try {
      for (const k of keys ?? []) await api(`${PATH_KEYS}/${encodeURIComponent(k.id)}`, { method: "DELETE" });
      const r = await api<KeyCreated>(PATH_KEYS, { method: "POST", body: JSON.stringify({ name: PUSH_NAME, scopes: [PUSH_SCOPE] }) });
      setPlain(r.key);
      setKeys([r]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  if (!keys) return <KitLoading rows={2} />;
  return (
    <div className="flex flex-col gap-4 pt-1" data-connect-pane="push">
      <p className="text-sm text-muted-foreground">一把推送凭据, 脚本, 服务器或任何程序带上它调接口, 消息就推到你这里。只能发消息, 不能读。</p>
      <Field label="推送凭据">
        {plain ? (
          <KitCopy field mono masked maskPeek={8} value={plain} label="复制" data-connect-push="plain" />
        ) : (
          <div className="flex h-9 items-center gap-2 rounded-md border border-border bg-muted/40 px-3 font-mono text-sm text-muted-foreground" data-connect-push={cur ? "masked" : "none"}>
            <KeyRound className="size-4 shrink-0" />
            {cur ? `${cur.prefix}${PUSH_MASK}` : "还没有, 点 生成"}
          </div>
        )}
      </Field>
      {cur && !plain && <p className="text-xs text-muted-foreground">明文只在生成时显示一次; 忘了就重新生成, 旧的随即失效。</p>}
      {plain && <KitNotice tone="warning">明文只显示这一次, 现在复制保存好。</KitNotice>}
      <div className="flex gap-2">
        <Button size="sm" variant={cur ? "outline" : "default"} disabled={busy} onClick={() => (cur ? setConfirm(true) : void make())} data-connect-push-make="">
          {cur ? <RefreshCw /> : <KeyRound />}
          {cur ? "重新生成" : "生成"}
        </Button>
      </div>
      {err && <KitNotice tone="danger">{err}</KitNotice>}
      <Field label="怎么调用">
        <KitCopy field mono multiline value={pushExample(plain || "<推送凭据>")} label="复制" data-connect-push-example="" />
      </Field>
      <p className="text-xs text-muted-foreground">可选字段: channel (群号或群名, 不写推给你自己), priority。</p>
      <KitConfirm open={confirm} onOpenChange={setConfirm} title="重新生成推送凭据?" description="旧凭据马上失效, 用它的脚本要换成新的。" action="重新生成" danger onConfirm={() => void make()} />
    </div>
  );
}
