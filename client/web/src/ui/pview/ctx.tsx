import {
  composeTheme,
  confirmParts,
  type ViewAction,
  type ViewTime,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type CSSProperties,
} from "react";
import type React from "react";
import { SECOND, timeText, type FormValues } from "../../core/pview-fmt";
import { THEME_VARS } from "../../core/theme.gen";
import { Ellipsis, Puzzle } from "lucide-react";
import { KitConfirm, KitMenu, KitMenuItems, KitOverlay } from "../kit";
import { NavIcon } from "../shell/NavIcon";
import { PopAction } from "./ViewV113";

// 插件界面 (#209) 的共享上下文: 动作交回 usePluginView, 时刻每秒走 (只有用到时刻的格子订阅它)
export type Act = (a: ViewAction, form?: FormValues) => Promise<boolean>;
export const ActCtx = createContext<Act>(async () => false);
export const NowCtx = createContext<number>(0);
// 宿主接管条目里的链接与图片 (信息流详情经切点 ui.feed.open, #666): 返回 true 表示已处理; 不给时链接照常开新标签页, 图片由 KitMedia 看大图
export type PvOpen = (t: {
  kind: "link" | "image";
  url: string;
  label?: string;
}) => boolean;
export const OpenCtx = createContext<PvOpen | null>(null);
// 依赖流点行与看板点卡 (#1160, #1309): 宿主接管时返回 true (待办页打开自己的详情, 切点 ui.todo.flow.open); 不接管才回到插件的 open 动作
export type FlowOpen = (id: string) => boolean;
export const FlowOpenCtx = createContext<FlowOpen | null>(null);

export function useNowTicker(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), SECOND);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function TimeText({ t }: { t: ViewTime }) {
  const now = useContext(NowCtx);
  return <span className="tabular-nums">{timeText(t, now || Date.now())}</span>;
}

const VARIANT = { primary: "default" } as const;
// 危险动作入口是红字中性按钮, 实心红只在确认键上 (patterns/confirm.md 第 5, 8 条)
const DANGER_TEXT = "text-sem-danger";
// 下拉贴着按钮下沿打开
const MENU_GAP = 4;

/**
 * 执行动作的确认 (#612, #2204): 写了 confirm 先弹确认 (问句是标题, 其余是后果), 确认键写 yes (不给是 label);
 * 有 alt 时确认框多一个选项 (如 "全部标看过" / "只改状态"), 选它执行 alt。go 是执行入口, dialog 放进组件树。
 */
export function useAsk(form?: () => FormValues) {
  const act = useContext(ActCtx);
  const accent = useContext(AccentCtx);
  const [ask, setAsk] = useState<ViewAction | null>(null);
  const run = (a: ViewAction) => act(a, form?.());
  const go = (a: ViewAction) => (a.confirm || a.ask ? setAsk(a) : void run(a));
  // 1.13 的对象形确认 (ask): 标题, 后果, 确认键与语气都由插件给; 字符串 confirm 照旧按问句拆
  const parts = ask?.ask ? { title: ask.ask.title, description: ask.ask.text } : ask?.confirm ? confirmParts(ask.confirm, ask.label) : null;
  const yes = ask ? (ask.ask?.yes ?? ask.yes ?? ask.label) : "";
  const close = () => setAsk(null);
  const pick = (a: ViewAction) => (close(), void run(a));
  const dialog =
    ask && parts ? (
      ask.alt ? (
        <KitOverlay
          open
          onClose={close}
          size="sm"
          title={parts.title}
          description={parts.description}
          footer={
            <div
              className="flex flex-wrap justify-end gap-2"
              style={accentStyle(accent)}
            >
              <Button type="button" variant="ghost" onClick={close}>
                取消
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => pick(ask.alt!)}
              >
                {ask.alt.label}
              </Button>
              <Button type="button" onClick={() => pick(ask)}>
                {yes}
              </Button>
            </div>
          }
        />
      ) : (
        <KitConfirm
          open
          onOpenChange={(o) => !o && close()}
          title={parts.title}
          description={parts.description}
          action={yes}
          danger={(ask.ask?.tone ?? ask.tone) === "danger"}
          onConfirm={() => run(ask)}
        />
      )
    ) : null;
  return { go, run, dialog };
}

/** 插件主色 (#2204, PluginView.accent): 只在这棵界面里换掉强调色 (按钮, 页签, 状态标签, 进度条, 星级, 格子; #2271 同用户强调色一层, 字色取对比度高的), 弹层与菜单在门户里, 要各自再套一层。 */
export const AccentCtx = createContext<string | undefined>(undefined);
const NO_BASE = { light: {}, dark: {} };
export function accentStyle(hex?: string): CSSProperties | undefined {
  if (!hex) return undefined;
  const on = composeTheme({ dark: false, base: NO_BASE, accent: hex }).onAccent ?? "";
  const vars: Record<string, string> = { "--sem-accent": hex, "--color-sem-accent": hex, "--sem-on-accent": on };
  for (const v of THEME_VARS.accent) vars[v] = hex;
  for (const v of THEME_VARS.onAccent) vars[v] = on;
  return vars as CSSProperties;
}

/** 一个动作按钮: 写了 confirm 先弹确认; 有 menu (#2204) 时点按弹出下拉 (如 "● 在看 ▾"), 选一项再执行那一项; 执行中禁用, 写了 pending 就先显示它。form 给了就把表单值一起带上; quiet 是常显在行尾的中性小按钮, 红色只在确认键上 (#612)。 */
const ICON_SIZE = { xs: "size-3", sm: "size-3.5" } as const;
export function ActionButton({
  a,
  form,
  size = "sm",
  disabled,
  quiet,
  block,
  more,
}: {
  a: ViewAction;
  form?: () => FormValues;
  size?: "xs" | "sm";
  disabled?: boolean;
  quiet?: boolean;
  // actions.block (#2351): 全宽按钮 (如 "看完第 n 话")
  block?: boolean;
  // 段头的 ⋯ 菜单 (1.13 section.menu): 只有图标的幽灵按钮, label 给读屏
  more?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const ask = useAsk(form);
  const go = async (x: ViewAction) => {
    if (x.confirm || x.ask) return ask.go(x);
    setBusy(true);
    try {
      await ask.run(x);
    } finally {
      setBusy(false);
    }
  };
  const variant = quiet
    ? "outline"
    : (VARIANT[a.tone as keyof typeof VARIANT] ?? "outline");
  const click = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!a.menu) return void go(a);
    const r = e.currentTarget.getBoundingClientRect();
    setAt({ x: r.left, y: r.bottom + MENU_GAP });
  };
  if (a.pop) return <PopAction a={a} size={size} />;
  return (
    <>
      <Button
        size={more ? "icon-xs" : size}
        variant={more ? "ghost" : variant}
        aria-label={more ? a.label : undefined}
        className={[a.tone === "danger" && !quiet ? DANGER_TEXT : "", block ? "w-full" : ""].join(" ").trim() || undefined}
        disabled={busy || disabled}
        aria-haspopup={a.menu ? "menu" : undefined}
        onClick={click}
      >
        {a.icon && (
          <NavIcon
            icon={a.icon}
            fallback={Puzzle}
            className={ICON_SIZE[size]}
          />
        )}
        {more ? <Ellipsis className={ICON_SIZE[size]} /> : busy && a.pending ? a.pending : a.label}
      </Button>
      {a.menu && (
        <KitMenu at={at} onClose={() => setAt(null)} label={a.label}>
          <KitMenuItems
            items={a.menu.map((m) => ({
              label: m.label,
              danger: m.tone === "danger",
              onSelect: () => void go(m),
            }))}
          />
        </KitMenu>
      )}
      {ask.dialog}
    </>
  );
}
