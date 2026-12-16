import { CONNECT_ADVANCED, CONNECT_WORKSPACE, CONNECT_WORKSPACE_NOTE, CONNECT_WORKSPACE_OFFLINE, AGENT_NAME_MAX, agentNameError, connectChoiceText, connectOptionsOf, connectScopeHint, connectSummary, connectValues, type AgentKind, type AgentProduct, type ConnectOption, type ConnectValues, type ConnectPlace, type ConnectWorkspace as WorkspaceState } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import type { ReactNode } from "react";
import { KitChips, KitFold, KitNotice, KitRow, KitRowGroup, KitSegment } from "../../kit";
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
export function ConnectWorkspace({ state, on, disabled, onChange }: { state: WorkspaceState; on: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="flex flex-col gap-2" data-connect-workspace={state}>
      <KitRowGroup>
        <KitRow size="sm" title={CONNECT_WORKSPACE} sub={CONNECT_WORKSPACE_NOTE} lines={2} actions={<Switch size="sm" aria-label={CONNECT_WORKSPACE} checked={on} disabled={disabled} onCheckedChange={onChange} />} />
      </KitRowGroup>
      {on && state === "offline" && <KitNotice tone="warning">{CONNECT_WORKSPACE_OFFLINE}</KitNotice>}
    </div>
  );
}
