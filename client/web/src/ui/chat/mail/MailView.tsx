import type { MailFacet, MailFacets, MailInfo } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import { CheckCheck, ChevronDown, Copy, Filter, KeyRound, Mail as MailIcon, MailCheck, MailOpen, Search, Send, Trash2, X, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Layout } from "../../../app/hooks";
import { nav } from "../../../app/router";
import { chats, type Message } from "../../../core/chats";
import { TXT_LOAD_MORE, TXT_LOADING } from "../../../core/constants";
import { link } from "../../../core/link";
import { mailFacets, mailForward, mailList, mailRemove, mailUnread, markAllMailSeen, markMailSeen, markMailUnseen } from "../../../core/mail";
import { shortTime } from "../../ChatList";
import { EmptyState, PageHeader } from "../../kit/Panes";
import { MailAvatar } from "./MailAvatar";
import { MailDetail, PickChat } from "./MailDetail";
import { LatestOtp, otpOf } from "./LatestOtp";
import { ALL_ICON, categoryIcon, dayLabel, KIND_MARK, VENDORS_ICON } from "./mail-ui";

const SEARCH_DELAY_MS = 300;
const NO_FACETS: MailFacets = { vendors: [], accounts: [], categories: [] };
// 筛选: 全部 / 某个分类 / 按厂商 (先列厂商, 选了再看信)
type Filter = { category?: string; vendor?: string; vendors?: boolean };

// 邮件群 (对照安卓 MailView, 仿 QQ 邮箱): 账号切换, 搜索, 分类标签 (带图标与数量), 按天分段的列表, 发件方图标; 电脑左列表右详情
export default function MailView({ channel, layout }: { channel: string; layout: Layout }) {
  const [facets, setFacets] = useState<MailFacets>(NO_FACETS);
  const [f, setF] = useState<Filter>({});
  const [account, setAccount] = useState<string | undefined>();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<Message[] | null>(null);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const [fwd, setFwd] = useState<Message | null>(null);
  // 最近一封验证码信: 第一页里最新的, 之后来的新信覆盖
  const [otp, setOtp] = useState<Message | null>(null);
  const [del, setDel] = useState<Message | null>(null);
  const gen = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [q]);

  const load = async (before?: number) => {
    const g = ++gen.current;
    try {
      const r = await mailList({ vendor: f.vendor, category: f.category, account, q: query || undefined, before });
      if (g !== gen.current) return;
      const got = r.messages.filter((m): m is Message => m.kind !== "metric");
      setItems((old) => (before ? [...(old ?? []), ...got] : got));
      const top = got.find((m) => otpOf(m));
      if (top) setOtp((old) => (!old || top.ts > old.ts ? top : old));
      setMore(r.more);
      setError(null);
    } catch (e) {
      if (g === gen.current) setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    if (f.vendors && !f.vendor) return;
    setItems(null);
    void load();
  }, [f, account, query]);

  // 新信进群: 只在没筛选也没搜索时插到最前, 筛选中不打扰
  const plain = !f.category && !f.vendor && !f.vendors && account === undefined && !query;
  useEffect(() => {
    void mailFacets()
      .then(setFacets)
      .catch(() => undefined);
    return link.frames.on((fr) => {
      const ev = fr.t === "ev" ? (fr.ev as Message) : null;
      if (!ev || ev.channel !== channel || ev.kind !== "event" || !ev.data.mail) return;
      // 验证码信不管在不在筛选里都更新顶部卡片, 并提示一下 (#177)
      const code = otpOf(ev);
      if (code) {
        setOtp((old) => (!old || ev.ts >= old.ts ? ev : old));
        toast(`新验证码 ${code}`, { action: { label: "复制", onClick: () => void navigator.clipboard.writeText(code) } });
      }
      if (!plain) return;
      setItems((old) => (old ? [ev, ...old.filter((m) => m.id !== ev.id)] : old));
    });
  }, [channel, plain]);

  useEffect(() => {
    if (items?.length) chats.markRead(channel);
  }, [items, channel]);

  const pick = (m: Message) => {
    markMailSeen(m.id);
    setOpen(m);
  };
  const allRead = () => {
    markAllMailSeen();
    setTick((n) => n + 1);
    toast.success("全部标为已读");
  };

  const narrow = layout === "narrow";
  if (narrow && open) return <MailDetail m={open} back={() => setOpen(null)} />;
  const total = facets.categories.reduce((n, c) => n + c.count, 0);
  const accounts = facets.accounts.filter((a) => a.key);

  const list = (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        title={<AccountPick accounts={accounts} value={account} onChange={setAccount} />}
        back={narrow ? () => nav("chat") : undefined}
        actions={
          <Button size="icon-sm" variant="ghost" aria-label="全部已读" title="全部已读" onClick={allRead}>
            <CheckCheck />
          </Button>
        }
      />
      <div className="flex flex-col gap-2 px-3 pt-3">
        <Input
          size="sm"
          leading={<Search />}
          trailing={
            q ? (
              <button type="button" aria-label="清空" onClick={() => setQ("")}>
                <X className="size-4" />
              </button>
            ) : undefined
          }
          placeholder="搜主题或发件人"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="flex flex-wrap gap-1.5 pb-2">
          <Tab icon={ALL_ICON} label="全部" count={total || undefined} on={!f.category && !f.vendor && !f.vendors} onClick={() => setF({})} />
          {facets.categories.map((c) => (
            <Tab key={c.key} icon={categoryIcon(c.key)} label={c.key} count={c.count} on={f.category === c.key} onClick={() => setF(f.category === c.key ? {} : { category: c.key })} />
          ))}
          {f.vendor ? (
            <Tab icon={VENDORS_ICON} label={f.vendor || "未知"} on close onClick={() => setF({ vendors: true })} />
          ) : (
            <Tab icon={VENDORS_ICON} label="按厂商" on={Boolean(f.vendors)} onClick={() => setF(f.vendors ? {} : { vendors: true })} />
          )}
        </div>
      </div>
      {f.vendors && !f.vendor ? (
        <VendorList vendors={facets.vendors} onPick={(v) => setF({ vendors: true, vendor: v })} />
      ) : (
        <>
        <LatestOtp latest={otp} />
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {error && <li className="p-3 text-sm text-destructive">{error}</li>}
          {!items && !error && <li className="p-6 text-center text-sm text-muted-foreground">{TXT_LOADING}</li>}
          {items?.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">没有邮件</li>}
          {items?.map((m, i) => {
            const day = dayLabel(m.ts);
            const head = i === 0 || dayLabel(items[i - 1]!.ts) !== day;
            return (
              <Fragment key={m.id}>
                {head && <li className="sticky top-0 z-10 bg-background/95 px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground backdrop-blur">{day}</li>}
                <Row
                  m={m}
                  active={open?.id === m.id}
                  onOpen={() => pick(m)}
                  act={{
                    vendor: (v) => setF({ vendors: true, vendor: v }),
                    search: (s) => setQ(s),
                    forward: (x) => setFwd(x),
                    remove: (x) => setDel(x),
                    changed: () => setTick((n) => n + 1),
                  }}
                />
              </Fragment>
            );
          })}
          {more && (
            <li className="p-2 text-center">
              <Button size="sm" variant="ghost" onClick={() => void load(items?.[items.length - 1]?.ts)}>
                {TXT_LOAD_MORE}
              </Button>
            </li>
          )}
        </ul>
        </>
      )}
    </div>
  );
  const dialogs = (
    <>
      {fwd && <PickChat onPick={(c) => void mailForward(fwd.id, c).then(() => toast.success("已转进群")).catch((e: Error) => toast.error(e.message))} onClose={() => setFwd(null)} />}
      {del && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDel(null)}
          title="删除这封邮件?"
          description="所有设备同步删除, 不能恢复。"
          confirmLabel="删除"
          tone="destructive"
          onConfirm={async () => {
            const m = del;
            await mailRemove(m.seq);
            setItems((old) => old?.filter((x) => x.id !== m.id) ?? old);
            if (open?.id === m.id) setOpen(null);
            setDel(null);
          }}
        />
      )}
    </>
  );
  if (narrow)
    return (
      <>
        {list}
        {dialogs}
      </>
    );
  return (
    <div className="flex h-full min-h-0 w-full">
      <section className="flex w-[400px] shrink-0 flex-col border-r border-border">{list}</section>
      <div className="flex min-w-0 flex-1 flex-col">{open ? (
          <div key={open.id} className="aioa-fade flex min-h-0 flex-1 flex-col">
            <MailDetail m={open} />
          </div>
        ) : (
          <EmptyState>选一封邮件</EmptyState>
        )}</div>
      {dialogs}
    </div>
  );
}

/** 标题处的账号切换: 只有一个收件账号时就是 "邮件"。 */
function AccountPick({ accounts, value, onChange }: { accounts: MailFacet[]; value?: string; onChange: (v?: string) => void }) {
  if (accounts.length < 2) return <span>邮件</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="flex min-w-0 items-center gap-1 rounded-md hover:text-foreground/80">
          <span className="truncate">{value ?? "全部账号"}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onSelect={() => onChange(undefined)}>全部账号</DropdownMenuItem>
        {accounts.map((a) => (
          <DropdownMenuItem key={a.key} onSelect={() => onChange(a.key)}>
            <span className="flex-1 truncate">{a.key}</span>
            <span className="text-xs text-muted-foreground">{a.count}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 顶部标签: 图标 + 名字 + 数量; 选中的反色实底, 一眼看出在哪; 放不下就换行, 不藏在横向滚动里。 */
function Tab({ icon: Icon, label, count, on, close, onClick }: { icon: LucideIcon; label: string; count?: number; on: boolean; close?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] transition-colors [&_svg]:size-3.5 ${
        on ? "border-foreground bg-foreground font-medium text-background shadow-xs" : "border-border/60 bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      <Icon />
      {label}
      {count !== undefined && <span className="text-xs tabular-nums opacity-70">{count}</span>}
      {close && <X />}
    </button>
  );
}

/** 按厂商: 每个厂商一行, 带发件方图标, 来信数与最近时间。 */
function VendorList({ vendors, onPick }: { vendors: MailFacet[]; onPick: (v: string) => void }) {
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
      {vendors.map((v) => (
        <li key={v.key}>
          <button type="button" onClick={() => onPick(v.key)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-muted">
            <MailAvatar addr={v.from ?? ""} label={v.key || "?"} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{v.key || "未知"}</span>
            <span className="text-xs text-muted-foreground">
              {v.count} 封 · {shortTime(v.last)}
            </span>
          </button>
        </li>
      ))}
      {!vendors.length && <li className="p-6 text-center text-sm text-muted-foreground">还没有厂商</li>}
    </ul>
  );
}

type RowAct = { vendor: (v: string) => void; search: (q: string) => void; forward: (m: Message) => void; remove: (m: Message) => void; changed: () => void };

function Row({ m, active, onOpen, act }: { m: Message; active: boolean; onOpen: () => void; act: RowAct }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const d = m.kind === "event" ? m.data : null;
  const mail = d?.mail as MailInfo | undefined;
  const code = mail?.otp?.code ?? mail?.code;
  const unread = mailUnread(m.id, m.ts) && !active;
  const mark = mail?.kind ? KIND_MARK[mail.kind] : undefined;
  const who = mail?.name || mail?.vendor || mail?.from || "?";
  const copy = (t: string, ok: string) => void navigator.clipboard.writeText(t).then(() => toast.success(ok));
  return (
    <li className="aioa-rise relative">
      <DropdownMenu open={menu !== null} onOpenChange={(o) => !o && setMenu(null)}>
        <DropdownMenuTrigger asChild>
          <span aria-hidden className="pointer-events-none absolute size-px" style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          <DropdownMenuItem onSelect={onOpen}>
            <MailOpen />
            打开
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              if (unread) markMailSeen(m.id);
              else markMailUnseen(m.id);
              act.changed();
            }}
          >
            {unread ? <MailCheck /> : <MailIcon />}
            {unread ? "标为已读" : "标为未读"}
          </DropdownMenuItem>
          {code && (
            <DropdownMenuItem onSelect={() => copy(code, "验证码已复制")}>
              <KeyRound />
              复制验证码 {code}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => act.forward(m)}>
            <Send />
            转进群
          </DropdownMenuItem>
          {mail?.vendor && (
            <DropdownMenuItem onSelect={() => act.vendor(mail.vendor)}>
              <Filter />
              只看 {mail.vendor}
            </DropdownMenuItem>
          )}
          {mail?.from && (
            <DropdownMenuItem onSelect={() => act.search(mail.from)}>
              <Search />
              搜这个发件人
            </DropdownMenuItem>
          )}
          {mail?.from && (
            <DropdownMenuItem onSelect={() => copy(mail.from, "已复制发件地址")}>
              <Copy />
              复制发件地址
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => act.remove(m)}>
            <Trash2 />
            删除
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button
        type="button"
        onClick={onOpen}
        onContextMenu={(e) => {
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          setMenu({ x: e.clientX - box.left, y: e.clientY - box.top });
        }}
        className={`group flex w-full items-start gap-3 rounded-lg px-2 py-2.5 text-left transition-colors ${active ? "bg-accent" : menu ? "bg-muted" : "hover:bg-muted/70"}`}
      >
        <span className="relative">
          <MailAvatar addr={mail?.from ?? ""} label={who} />
          {unread && <span className="absolute -top-0.5 -left-0.5 size-2.5 rounded-full border-2 border-background bg-primary" aria-label="未读" />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className={`min-w-0 flex-1 truncate text-sm ${unread ? "font-semibold text-foreground" : "font-medium text-foreground/90"}`}>{who}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{shortTime(m.ts)}</span>
          </span>
          <span className={`block truncate text-sm ${unread ? "text-foreground" : "text-foreground/80"}`}>{d?.title || "(无主题)"}</span>
          <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            {mark && (
              <span className={`flex shrink-0 items-center gap-0.5 ${mark.tone} [&_svg]:size-3`}>
                <mark.icon />
                {mark.label}
              </span>
            )}
            {code && (
              <span
                role="button"
                tabIndex={0}
                title="复制验证码"
                onClick={(e) => {
                  e.stopPropagation();
                  void navigator.clipboard.writeText(code).then(() => toast.success("验证码已复制"));
                }}
                className="flex shrink-0 items-center gap-1 rounded-md border border-border px-1.5 py-px font-mono text-foreground hover:bg-background"
              >
                {code}
                <Copy className="size-3" />
              </span>
            )}
            {mail?.kind !== "marketing" && (mail?.brief || d?.summary) && <span className="min-w-0 truncate">{mail?.brief || d?.summary}</span>}
          </span>
        </span>
      </button>
    </li>
  );
}
