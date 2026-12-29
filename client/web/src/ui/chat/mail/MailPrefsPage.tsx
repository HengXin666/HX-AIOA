import { MAIL_IMAGE_POLICIES, isMailAddr, mailTargetKey, type MailDest, type MailDests, type MailImagePolicy, type MailPrefsView, type MailRule, type MailTarget } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenuCheckboxItem, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from "@hx/ui/ui/dropdown-menu";
import { Switch } from "@hx/ui/ui/switch";
import { Forward, ImageIcon, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { chats, titleOf } from "../../../core/chats";
import { addMailDest, loadMailDests, loadMailPrefs, loadMailRules, saveMailPrefs, saveMailRules } from "../../../core/mail-prefs";
import { KitBlock, KitQuiet, KitRow, KitRowGroup, KitLoading, KitNameDialog } from "../../kit";
import { PickChat } from "./MailDetail";
import { NewRuleDialog } from "./MailRuleNew";
import { PageHeader } from "../../kit/Panes";
import { INFO_TITLE } from "../info/model";

export const TXT_MAIL_PREFS = INFO_TITLE.mail;

// 邮件会话设置 (#416, 对照安卓 MailPrefsSheet): 远程图片默认策略与按发件人的偏好, 自动转发规则 (条件全满足或全部邮件就转进群或转到邮箱); 规则在这里新建, 开关, 改目标, 删
const err = (e: unknown) => kitToast.error(e instanceof Error ? e.message : String(e));
const POLICY: Record<MailImagePolicy, string> = { known: "只显示认识的厂商", all: "全部显示", none: "全部拦截" };
const IMAGES = { show: "显示图片", block: "拦截图片" } as const;
const STYLE = { adapt: "跟随深色", original: "原样", text: "纯文本" } as const;
const nameOf = (ch: string) => {
  const c = chats.meta(ch);
  return c ? titleOf(c) : ch;
};

const MAX_ADDR = 254;
type PickKind = "chat" | "email" | "add";
const addrOk = (v: string) => (isMailAddr(v.trim().toLowerCase()) ? null : "邮箱地址不合法");
const targetText = (t: MailTarget) => ("email" in t ? `转到 ${t.email}` : `转进 ${nameOf(t.chat)}`);

/** 一条规则的条件, 合成一行。 */
export function ruleLine(r: MailRule): string {
  if (r.all) return "全部邮件";
  return [r.from && `发件人 ${r.from}`, r.domain && `域名 ${r.domain}`, r.category && `分类 ${r.category}`, r.subject && `标题含 "${r.subject}"`, r.to && `收件 ${r.to}`].filter(Boolean).join(" 且 ");
}

function PrefsBlock() {
  const [p, setP] = useState<MailPrefsView | null>(null);
  useEffect(() => void loadMailPrefs().then(setP, err), []);
  if (!p) return <KitBlock title="显示偏好" icon={<ImageIcon />}>{<KitLoading />}</KitBlock>;
  const save = (next: MailPrefsView) => {
    const prev = p;
    setP(next);
    void saveMailPrefs({ images: next.images, senders: next.senders }).catch((e) => (setP(prev), err(e)));
  };
  const senders = Object.entries(p.senders).sort(([a], [b]) => a.localeCompare(b));
  return (
    <KitBlock title="显示偏好" icon={<ImageIcon />} hint="白名单是分类表里认识的厂商, 其余按每个发件人的设置, 没设置的按默认">
      <KitRow
        size="sm"
        title="远程图片"
        sub={`认识的厂商 ${p.known.length} 个`}
        value={POLICY[p.images]}
        mark="mail-images"
        menu={
          <>
            <DropdownMenuRadioGroup value={p.images} onValueChange={(v) => save({ ...p, images: v as MailImagePolicy })}>
              {MAIL_IMAGE_POLICIES.map((k) => (
                <DropdownMenuRadioItem key={k} value={k}>
                  {POLICY[k]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        }
      />
      {senders.length ? (
        <KitRowGroup empty={false}>
          {senders.map(([k, v]) => (
            <KitRow
              key={k}
              size="sm"
              title={k}
              sub={[v.images && IMAGES[v.images], v.style && STYLE[v.style]].filter(Boolean).join(" · ")}
              lines={1}
              reveal="hover"
              actions={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`删除 ${k} 的设置`}
                  onClick={() => {
                    const { [k]: _gone, ...rest } = p.senders;
                    save({ ...p, senders: rest });
                  }}
                >
                  <Trash2 />
                </Button>
              }
            />
          ))}
        </KitRowGroup>
      ) : (
        <KitQuiet icon={<ImageIcon />}>还没有按发件人的设置; 在安卓邮件详情里点 "总是显示" 或切换样式会记在这里</KitQuiet>
      )}
    </KitBlock>
  );
}

/** 一条规则的目标: 当前目标, CF 里的目标邮箱 (待验证的不能选), 换群, 手填邮箱, 命中后停。 */
function TargetMenu({ r, dests, onTarget, onStop, onPick }: { r: MailRule; dests: MailDest[]; onTarget: (t: MailTarget) => void; onStop: (v: boolean) => void; onPick: (kind: PickKind) => void }) {
  const cur = mailTargetKey(r.target);
  const listed = dests.some((d) => mailTargetKey({ email: d.email }) === cur);
  return (
    <>
      <DropdownMenuLabel>转到</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={cur} onValueChange={(v) => v !== cur && onTarget({ email: v.slice(v.indexOf(":") + 1) })}>
        {!listed && <DropdownMenuRadioItem value={cur}>{targetText(r.target)}</DropdownMenuRadioItem>}
        {dests.map((d) => (
          <DropdownMenuRadioItem key={d.email} value={mailTargetKey({ email: d.email })} disabled={!d.verified}>
            {d.verified ? d.email : `${d.email} (待验证)`}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuItem onSelect={() => onPick("chat")}>换一个群...</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onPick("email")}>手填已验证的邮箱...</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => onPick("add")}>添加转发邮箱...</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem checked={r.stop} onCheckedChange={(v) => onStop(v === true)}>
        命中后不再看后面的规则
      </DropdownMenuCheckboxItem>
    </>
  );
}

function RulesBlock() {
  const [rules, setRules] = useState<MailRule[] | null>(null);
  const [dests, setDests] = useState<MailDests>({ dests: [] });
  const [pick, setPick] = useState<{ id: string; kind: PickKind } | null>(null);
  const [creating, setCreating] = useState(false);
  useEffect(() => void loadMailRules().then(setRules, err), []);
  useEffect(() => void loadMailDests().then(setDests, (e: unknown) => setDests({ dests: [], error: e instanceof Error ? e.message : String(e) })), []);
  const save = async (next: MailRule[]) => {
    const prev = rules;
    setRules(next);
    try {
      await saveMailRules(next);
    } catch (e) {
      setRules(prev);
      throw e;
    }
  };
  const patch = (id: string, p: Partial<MailRule>) => rules && save(rules.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const hint = `新邮件满足条件就由服务端转进群或转到邮箱; 转邮箱只对在 CF 验证过的地址有效${dests.error ? `。${dests.error}; 仍可手填已验证的地址` : ""}`;
  const add = (
    <Button size="sm" variant="outline" disabled={!rules} onClick={() => setCreating(true)}>
      <Plus />
      新建转发
    </Button>
  );
  return (
    <KitBlock title="自动转发" icon={<Forward />} count={rules?.length} hint={hint} action={add}>
      {!rules ? (
        <KitLoading />
      ) : rules.length ? (
        <KitRowGroup empty={false}>
          {rules.map((r) => (
            <KitRow
              key={r.id}
              size="sm"
              title={`${targetText(r.target)}${r.keep ? "" : " · 转完删掉"}${r.stop ? " · 到此为止" : ""}`}
              sub={ruleLine(r)}
              menu={<TargetMenu r={r} dests={dests.dests} onTarget={(target) => void patch(r.id, { target })?.catch(err)} onStop={(stop) => void patch(r.id, { stop })?.catch(err)} onPick={(kind) => setPick({ id: r.id, kind })} />}
              actions={
                <>
                  <Switch size="sm" aria-label="启用" checked={r.on} onCheckedChange={(v) => void patch(r.id, { on: v })?.catch(err)} />
                  <Button size="icon-xs" variant="ghost" aria-label="删除规则" onClick={() => void save(rules.filter((x) => x.id !== r.id)).catch(err)}>
                    <Trash2 />
                  </Button>
                </>
              }
            />
          ))}
        </KitRowGroup>
      ) : (
        <KitQuiet icon={<Forward />}>还没有转发规则; 点右上 "新建转发" 选目标邮箱和条件 (或全部邮件) 即可添加</KitQuiet>
      )}
      {creating && rules && <NewRuleDialog dests={dests} onDests={setDests} onSave={(r) => save([...rules, r])} onClose={() => setCreating(false)} />}
      {pick?.kind === "chat" && <PickChat onPick={(chat) => void patch(pick.id, { target: { chat } })?.catch(err)} onClose={() => setPick(null)} />}
      <KitNameDialog
        open={pick?.kind === "email"}
        onClose={() => setPick(null)}
        title="转到邮箱"
        description="填在 CF 后台验证过的地址, 没验证的转不出去"
        placeholder="name@example.com"
        maxLength={MAX_ADDR}
        validate={addrOk}
        onSubmit={(v) => pick && patch(pick.id, { target: { email: v.trim().toLowerCase() } })}
      />
      <KitNameDialog
        open={pick?.kind === "add"}
        onClose={() => setPick(null)}
        title="添加转发邮箱"
        confirm="添加"
        description="CF 会给这个地址发验证信, 对方点了链接后才能选"
        placeholder="name@example.com"
        maxLength={MAX_ADDR}
        validate={addrOk}
        onSubmit={async (v) => {
          const email = v.trim().toLowerCase();
          setDests(await addMailDest(email));
          kitToast.success(`已添加 ${email}, 待验证`);
        }}
      />
    </KitBlock>
  );
}

/** 子页 mail: 邮件会话的显示偏好与自动转发规则。 */
export function MailPrefsPage() {
  return (
    <>
      <PrefsBlock />
      <RulesBlock />
    </>
  );
}

/** 邮件页页头进的设置页 (#2284): 邮件在插件空间整页时群信息页进不去, 从这里改偏好与规则。 */
export function MailPrefsPane({ back }: { back: () => void }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title={TXT_MAIL_PREFS} back={back} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 pb-8">
          <MailPrefsPage />
        </div>
      </div>
    </div>
  );
}
