import { MAIL_CATEGORIES, isMailAddr, type MailCategory, type MailDests, type MailRule, type MailTarget } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { useState } from "react";
import { chats, titleOf } from "../../../core/chats";
import { addMailDest } from "../../../core/mail-prefs";
import { KitOverlay, KitSegment, kitToast } from "../../kit";

// 新建转发 (#2284 m5, 对照安卓 NewRuleForm): 先选目标 (已验证邮箱 / 手填 / 添加新地址, 也可选群), 条件都可空, 或打开 "全部邮件"
type Kind = "email" | "chat";
const KINDS = [
  { value: "email", label: "转到邮箱" },
  { value: "chat", label: "转进群" },
] as const;
const MANUAL = "__manual";
const ANY = "__any";
const MAX_ADDR = 254;
const PH_MAIL = "name@example.com";
const OPTIONAL = "可空";
const TXT_KEEP = "同时在邮件列表里保留";
const TXT_STOP = "命中后不再看后面的规则";
const TXT_ALL = "全部邮件";
const TOKEN_HINT = "读不到 CF 里的地址列表 (多半是没配 CF_MAIL_TOKEN), 仍可手填已在 CF 验证过的地址";

type Conds = { from: string; domain: string; subject: string; to: string; category: MailCategory | "" };
const NO_CONDS: Conds = { from: "", domain: "", subject: "", to: "", category: "" };
const lower = (v: string) => v.trim().toLowerCase();

/** 拼成一条规则; 不完整时回原因。 */
export function draftRule(target: MailTarget | null, all: boolean, c: Conds, keep: boolean, stop: boolean): MailRule | string {
  if (!target) return "先选转到哪";
  const rule: MailRule = { id: `r${Date.now().toString(36)}`, on: true, target, keep, stop };
  if (all) return { ...rule, all: true };
  const conds: Partial<MailRule> = {};
  if (lower(c.from)) conds.from = lower(c.from);
  if (lower(c.domain)) conds.domain = lower(c.domain);
  if (c.subject.trim()) conds.subject = c.subject.trim();
  if (lower(c.to)) conds.to = lower(c.to);
  if (c.category) conds.category = c.category;
  return Object.keys(conds).length ? { ...rule, ...conds } : "至少填一个条件, 或打开全部邮件";
}

export function NewRuleDialog({ dests, onDests, onSave, onClose }: { dests: MailDests; onDests: (d: MailDests) => void; onSave: (r: MailRule) => Promise<unknown>; onClose: () => void }) {
  const verified = dests.dests.filter((d) => d.verified);
  const [kind, setKind] = useState<Kind>("email");
  const [pick, setPick] = useState<string>(verified[0]?.email ?? MANUAL);
  const [typed, setTyped] = useState("");
  const [chat, setChat] = useState("");
  const [all, setAll] = useState(false);
  const [c, setC] = useState<Conds>(NO_CONDS);
  const [keep, setKeep] = useState(true);
  const [stop, setStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const addr = lower(typed);
  const email = pick === MANUAL ? (isMailAddr(addr) ? addr : null) : pick;
  const target: MailTarget | null = kind === "email" ? (email ? { email } : null) : chat ? { chat } : null;
  const rule = draftRule(target, all, c, keep, stop);
  const set = (k: keyof Conds) => (e: { target: { value: string } }) => setC({ ...c, [k]: e.target.value });
  const pending = dests.dests.find((d) => d.email === addr && !d.verified);
  const addDest = async () => {
    try {
      onDests(await addMailDest(addr));
      kitToast.success(`已添加 ${addr}, CF 发了验证信, 对方点链接后才转得出去`);
    } catch (e) {
      kitToast.error(e instanceof Error ? e.message : String(e));
    }
  };
  const submit = () => {
    if (typeof rule === "string" || busy) return;
    setBusy(true);
    onSave(rule).then(
      () => onClose(),
      (e: unknown) => (setBusy(false), kitToast.error(e instanceof Error ? e.message : String(e))),
    );
  };
  return (
    <KitOverlay open onClose={onClose} title="新建转发" description="新邮件满足条件就由服务端转出; 转邮箱是原信 (含附件) 原样转发" action={{ label: typeof rule === "string" ? rule : "保存", disabled: typeof rule === "string" || busy }} onSubmit={submit}>
      <div className="flex flex-col gap-4">
        <KitSegment label="转到哪" options={KINDS} value={kind} onChange={setKind} fill />
        {kind === "email" ? (
          <>
            {dests.error && <p className="text-muted-foreground text-xs">{TOKEN_HINT}</p>}
            <Field label="目标邮箱" description="只有在 CF 邮件路由里验证过的地址才转得出去">
              <Select value={pick} onValueChange={setPick}>
                <SelectTrigger aria-label="目标邮箱">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {verified.map((d) => (
                    <SelectItem key={d.email} value={d.email}>
                      {d.email}
                    </SelectItem>
                  ))}
                  <SelectItem value={MANUAL}>手填地址...</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {pick === MANUAL && (
              <Field label="地址" error={addr && !isMailAddr(addr) ? "邮箱地址不合法" : undefined} description={pending ? "已添加, 等对方点验证信" : undefined}>
                <div className="flex gap-2">
                  <Input value={typed} maxLength={MAX_ADDR} placeholder={PH_MAIL} onChange={(e) => setTyped(e.target.value)} autoFocus />
                  <Button type="button" variant="outline" disabled={!isMailAddr(addr) || dests.dests.some((d) => d.email === addr)} onClick={() => void addDest()}>
                    添加为转发邮箱
                  </Button>
                </div>
              </Field>
            )}
          </>
        ) : (
          <Field label="目标群">
            <Select value={chat} onValueChange={setChat}>
              <SelectTrigger aria-label="目标群">
                <SelectValue placeholder="选一个群" />
              </SelectTrigger>
              <SelectContent>
                {chats
                  .ordered()
                  .filter((x) => x.view !== "mail")
                  .map((x) => (
                    <SelectItem key={x.channel} value={x.channel}>
                      {titleOf(x)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field label={TXT_ALL} description="不看条件, 每封新信都转" orientation="horizontal">
          <Switch checked={all} onCheckedChange={setAll} aria-label={TXT_ALL} />
        </Field>
        {!all && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="发件人">
              <Input value={c.from} maxLength={MAX_ADDR} placeholder={OPTIONAL} onChange={set("from")} />
            </Field>
            <Field label="发件域名 (含子域名)">
              <Input value={c.domain} maxLength={MAX_ADDR} placeholder={OPTIONAL} onChange={set("domain")} />
            </Field>
            <Field label="标题含">
              <Input value={c.subject} maxLength={100} placeholder={OPTIONAL} onChange={set("subject")} />
            </Field>
            <Field label="收件地址">
              <Input value={c.to} maxLength={MAX_ADDR} placeholder={OPTIONAL} onChange={set("to")} />
            </Field>
            <Field label="分类">
              <Select value={c.category || ANY} onValueChange={(v) => setC({ ...c, category: v === ANY ? "" : (v as MailCategory) })}>
                <SelectTrigger aria-label="分类">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>不限</SelectItem>
                  {MAIL_CATEGORIES.map((k) => (
                    <SelectItem key={k} value={k}>
                      {k}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}
        <Field label={TXT_KEEP} orientation="horizontal">
          <Switch checked={keep} onCheckedChange={setKeep} aria-label={TXT_KEEP} />
        </Field>
        <Field label={TXT_STOP} orientation="horizontal">
          <Switch checked={stop} onCheckedChange={setStop} aria-label={TXT_STOP} />
        </Field>
      </div>
    </KitOverlay>
  );
}
