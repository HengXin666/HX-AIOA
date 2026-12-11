import { CONNECT_ADVANCED, CONNECT_OPTIONS, AGENT_NAME_MAX, agentNameError, connectSummary, connectValues, type AgentKind, type ConnectOption, type ConnectValues } from "@hx-aioa/protocol";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { KitChips, KitFold, KitSegment } from "../../kit";
import { NAME_LABEL } from "./connect-model";

function OptionPick({ o, value, disabled, onChange }: { o: ConnectOption; value: string[]; disabled: boolean; onChange: (v: string[]) => void }) {
  const options = o.choices.map((c) => ({ value: c.value, label: c.label, disabled }));
  return (
    <div className="flex flex-col gap-1.5" data-connect-option={o.id}>
      <p className="text-xs text-muted-foreground">{o.label}</p>
      {o.multi ? (
        <KitChips label={o.label} multiple wrap options={options} value={value} onChange={(v) => v.length && onChange(v)} />
      ) : (
        <KitSegment label={o.label} options={options} value={value[0] ?? null} onChange={(v) => onChange([v])} />
      )}
    </div>
  );
}

/** 接入弹窗的名称与默认收起的高级设置 (#586): 名称与群里已有的 Agent (taken) 重名时就地提示; 项目照协议 CONNECT_OPTIONS 画, 与安卓 ConnectSettings 同一张表。 */
export function ConnectSettings({ kind, name, taken, values, disabled, onName, onValues }: { kind: AgentKind; name: string; taken: readonly string[]; values: ConnectValues; disabled: boolean; onName: (v: string) => void; onValues: (v: ConnectValues) => void }) {
  const all = connectValues(kind, values);
  const error = agentNameError(name, taken);
  return (
    <div className="flex flex-col gap-3" data-connect-settings="">
      <Field label={NAME_LABEL} error={error || undefined}>
        <Input value={name} maxLength={AGENT_NAME_MAX * 2} disabled={disabled} onChange={(e) => onName(e.target.value)} aria-invalid={!!error} data-connect-name="" />
      </Field>
      <KitFold title={CONNECT_ADVANCED} summary={connectSummary(kind, values)}>
        <div className="flex flex-col gap-3" data-connect-advanced="">
          {CONNECT_OPTIONS[kind].map((o) => (
            <OptionPick key={o.id} o={o} value={all[o.id]} disabled={disabled} onChange={(v) => onValues({ ...values, [o.id]: v })} />
          ))}
        </div>
      </KitFold>
    </div>
  );
}
