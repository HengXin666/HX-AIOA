import { MAIL_IMAGE_POLICIES, type MailImagePolicy, type MailPrefsView, type MailRule } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@hx/ui/ui/dropdown-menu";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@hx/ui/ui/item";
import { Switch } from "@hx/ui/ui/switch";
import { Forward, ImageIcon, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { chats, titleOf } from "../../../core/chats";
import { TXT_LOADING } from "../../../core/constants";
import { loadMailPrefs, loadMailRules, saveMailPrefs, saveMailRules } from "../../../core/mail-prefs";
import { KitBlock, KitQuiet } from "../../kit";
import { MenuRow } from "../MenuRow";

// 邮件会话设置 (#416, 对照安卓 MailPrefsSheet): 远程图片默认策略与按发件人的偏好, 自动转发规则 (条件全满足就转进群); 规则与发件人偏好在安卓邮件详情里加, 这里看, 开关, 删
const err = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
const POLICY: Record<MailImagePolicy, string> = { known: "只显示认识的厂商", all: "全部显示", none: "全部拦截" };
const IMAGES = { show: "显示图片", block: "拦截图片" } as const;
const STYLE = { adapt: "跟随深色", original: "原样", text: "纯文本" } as const;
const nameOf = (ch: string) => {
  const c = chats.meta(ch);
  return c ? titleOf(c) : ch;
};

/** 一条规则的条件, 合成一行。 */
export function ruleLine(r: MailRule): string {
  return [r.from && `发件人 ${r.from}`, r.domain && `域名 ${r.domain}`, r.category && `分类 ${r.category}`, r.subject && `标题含 "${r.subject}"`, r.to && `收件 ${r.to}`].filter(Boolean).join(" 且 ");
}

function PrefsBlock() {
  const [p, setP] = useState<MailPrefsView | null>(null);
  useEffect(() => void loadMailPrefs().then(setP, err), []);
  if (!p) return <KitBlock title="显示偏好" icon={<ImageIcon />}>{<p className="text-sm text-muted-foreground">{TXT_LOADING}</p>}</KitBlock>;
  const save = (next: MailPrefsView) => {
    const prev = p;
    setP(next);
    void saveMailPrefs({ images: next.images, senders: next.senders }).catch((e) => (setP(prev), err(e)));
  };
  const senders = Object.entries(p.senders).sort(([a], [b]) => a.localeCompare(b));
  return (
    <KitBlock title="显示偏好" icon={<ImageIcon />} hint="白名单是分类表里认识的厂商, 其余按每个发件人的设置, 没设置的按默认">
      <MenuRow title="远程图片" sub={`认识的厂商 ${p.known.length} 个`} value={POLICY[p.images]} inset={false} mark="mail-images">
        <DropdownMenuRadioGroup value={p.images} onValueChange={(v) => save({ ...p, images: v as MailImagePolicy })}>
          {MAIL_IMAGE_POLICIES.map((k) => (
            <DropdownMenuRadioItem key={k} value={k}>
              {POLICY[k]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </MenuRow>
      {senders.length ? (
        <ItemGroup size="sm" className="-mx-2">
          {senders.map(([k, v]) => (
            <Item key={k} size="sm">
              <ItemContent>
                <ItemTitle>{k}</ItemTitle>
                <ItemDescription>{[v.images && IMAGES[v.images], v.style && STYLE[v.style]].filter(Boolean).join(" · ")}</ItemDescription>
              </ItemContent>
              <ItemActions>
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
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      ) : (
        <KitQuiet icon={<ImageIcon />}>还没有按发件人的设置; 在安卓邮件详情里点 "总是显示" 或切换样式会记在这里</KitQuiet>
      )}
    </KitBlock>
  );
}

function RulesBlock() {
  const [rules, setRules] = useState<MailRule[] | null>(null);
  useEffect(() => void loadMailRules().then(setRules, err), []);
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
  return (
    <KitBlock title="自动转发" icon={<Forward />} count={rules?.length} hint="新邮件满足条件就由服务端转进群">
      {!rules ? (
        <p className="text-sm text-muted-foreground">{TXT_LOADING}</p>
      ) : rules.length ? (
        <ItemGroup size="sm" className="-mx-2">
          {rules.map((r) => (
            <Item key={r.id} size="sm">
              <ItemContent>
                <ItemTitle>{`转进 ${nameOf(r.channel)}${r.keep ? "" : " · 转完删掉"}`}</ItemTitle>
                <ItemDescription lines={2}>{ruleLine(r)}</ItemDescription>
              </ItemContent>
              <ItemActions reveal="always">
                <Switch size="sm" aria-label="启用" checked={r.on} onCheckedChange={(v) => void save(rules.map((x) => (x.id === r.id ? { ...x, on: v } : x))).catch(err)} />
                <Button size="icon-xs" variant="ghost" aria-label="删除规则" onClick={() => void save(rules.filter((x) => x.id !== r.id)).catch(err)}>
                  <Trash2 />
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      ) : (
        <KitQuiet icon={<Forward />}>还没有转发规则; 在安卓邮件详情里 "转进群" 时打开 "以后自动转" 即可添加</KitQuiet>
      )}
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
