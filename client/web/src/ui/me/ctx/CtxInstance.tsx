import { CTX_SETTING_ISSUER_PREFIX, CTX_SETTING_TTL, ctxPrefixOn, CTX_TTL_DEFAULT_DAYS, PATH_SETTINGS } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Switch } from "@hx/ui/ui/switch";
import { SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { api } from "../../../core/auth";
import { KitBlock } from "../../kit";
import { errText } from "../parts";
import { TTL_ERROR, parseTtl } from "./ctx-model";

export type Instance = { prefix: boolean; ttl: number };
export type InstanceApi = {
  inst: Instance | null;
  setPrefix: (prefix: boolean) => void;
  setTtl: (days: number) => Promise<boolean>;
};

const patch = (body: Record<string, unknown>) => api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify(body) });

/** 主人才能读写实例设置: 名字前缀开关与新令牌的默认有效期。 */
export function useInstance(owner: boolean): InstanceApi {
  const [inst, setInst] = useState<Instance | null>(null);
  useEffect(() => {
    if (!owner) return;
    void api<{ settings?: Record<string, unknown> }>(PATH_SETTINGS).then(
      (r) =>
        setInst({
          prefix: ctxPrefixOn(r.settings?.[CTX_SETTING_ISSUER_PREFIX]),
          ttl: parseTtl(String(r.settings?.[CTX_SETTING_TTL] ?? "")) ?? CTX_TTL_DEFAULT_DAYS,
        }),
      () => setInst({ prefix: false, ttl: CTX_TTL_DEFAULT_DAYS }),
    );
  }, [owner]);
  const setPrefix = (prefix: boolean) => {
    const prev = inst;
    setInst((x) => (x ? { ...x, prefix } : x));
    void patch({ [CTX_SETTING_ISSUER_PREFIX]: prefix }).catch((e) => {
      setInst(prev);
      kitToast.error(errText(e));
    });
  };
  const setTtl = (ttl: number) =>
    patch({ [CTX_SETTING_TTL]: ttl }).then(
      () => (setInst((x) => (x ? { ...x, ttl } : x)), true),
      (e) => (kitToast.error(errText(e)), false),
    );
  return { inst, setPrefix, setTtl };
}

function TtlField({ ttl, setTtl }: { ttl: number | null; setTtl: InstanceApi["setTtl"] }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => setText(ttl === null ? "" : String(ttl)), [ttl]);
  const days = parseTtl(text);
  const save = async () => {
    if (days === null) return setError(TTL_ERROR);
    setSaving(true);
    await setTtl(days);
    setSaving(false);
  };
  return (
    <Field label="新令牌默认有效期 (天)" description="颁发时不填有效期就用它; 已颁发的令牌到期时间不变" error={error}>
      <Input
        inputMode="numeric"
        className="max-w-48"
        value={text}
        disabled={ttl === null}
        onChange={(e) => (setText(e.target.value), setError(""))}
        onKeyDown={(e) => e.key === "Enter" && void save()}
        data-ctx-ttl=""
        trailing={
          <Button size="xs" variant="ghost" disabled={ttl === null || saving || days === ttl} onClick={() => void save()} data-ctx-ttl-save="">
            保存
          </Button>
        }
      />
    </Field>
  );
}

// 我 → 外接令牌底部, 只给主人: 对本实例所有外接令牌生效
export function CtxInstance({ inst, setPrefix, setTtl }: InstanceApi) {
  return (
    <KitBlock title="实例设置" icon={<SlidersHorizontal />} hint="只有主人能改, 对本实例所有外接令牌生效">
      <Field label="本地 Agent 名字带颁发者前缀" description='开: "小明的助手"; 关: 只显示 "助手", 别人更难看出是谁的 Agent; 已发出的消息保留原名' orientation="horizontal">
        <Switch checked={inst?.prefix ?? true} disabled={!inst} onCheckedChange={setPrefix} data-ctx-prefix="" />
      </Field>
      <TtlField ttl={inst?.ttl ?? null} setTtl={setTtl} />
    </KitBlock>
  );
}
