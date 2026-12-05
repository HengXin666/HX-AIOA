import { Bell, ChevronRight, Database, GitBranch, HardDrive, Info, Keyboard, Palette, Puzzle, ScrollText, Share2, UserRound, Users } from "lucide-react";
import { useShares } from "../../core/shares";
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useLinkState, useMyFace, useUser } from "../../app/hooks";
import { link, nav } from "../../app/router";
import { EmptyState, PageHeader, TwoPane } from "../kit/Panes";
import type { AreaProps } from "../Shell";
import { KeyRound } from "lucide-react";
import { UserAvatar } from "../UserAvatar";
import { PROJECT_ICON, useManagesWorkspace, WORKSPACES_ICON } from "../project/me-pages";

// ws: 管理任一工作区才有; hidden: 不进列表, 只能从链接进 (个人信息页 #/me/profile/<账号>), arg 为路径第二段; wide: 内容区放宽 (插件市场的卡片网格)
type Page = { id: string; label: string; icon: ReactNode; group: string; admin?: boolean; owner?: boolean; ws?: boolean; hidden?: boolean; wide?: boolean; load: ComponentType<{ owner: boolean; arg?: string }> };
// 对照安卓 "我的" (docs/client/settings-map.md): 代理, 保活, 系统权限, APK 更新在 Web 端去掉
const PAGES: Page[] = [
  { id: "account", label: "账号", icon: <UserRound />, group: "账号", load: lazy(() => import("./Account")) },
  { id: "github", label: "GitHub", icon: <GitBranch />, group: "账号", load: lazy(() => import("./GithubBind")) },
  { id: "profile", label: "个人信息", icon: <UserRound />, group: "账号", hidden: true, load: lazy(() => import("./Profile")) },
  { id: "notify", label: "通知", icon: <Bell />, group: "常用", load: lazy(() => import("./Notify")) },
  { id: "look", label: "外观", icon: <Palette />, group: "常用", load: lazy(() => import("./Look")) },
  { id: "sources", label: "数据源与接入", icon: <Database />, group: "数据", owner: true, load: lazy(() => import("./Sources")) },
  { id: "plugins", label: "插件", icon: <Puzzle />, group: "数据", wide: true, load: lazy(() => import("./Plugins")) },
  { id: "shares", label: "共享", icon: <Share2 />, group: "数据", load: lazy(() => import("./Shares")) },
  { id: "ctx", label: "外接令牌", icon: <KeyRound />, group: "数据", load: lazy(() => import("./ctx/CtxPage")) },
  { id: "storage", label: "存储", icon: <HardDrive />, group: "数据", load: lazy(() => import("./Storage")) },
  { id: "members", label: "成员与邀请", icon: <Users />, group: "管理", admin: true, load: lazy(() => import("./Members")) },
  { id: "workspaces", label: "工作区", icon: WORKSPACES_ICON, group: "管理", ws: true, load: lazy(() => import("./Workspaces")) },
  { id: "project", label: "项目设置", icon: PROJECT_ICON, group: "管理", hidden: true, load: lazy(() => import("../project/ProjectSettings")) },
  { id: "prompts", label: "提示词", icon: <ScrollText />, group: "管理", owner: true, wide: true, load: lazy(() => import("./Prompts")) },
  { id: "keys", label: "快捷键", icon: <Keyboard />, group: "系统", load: lazy(() => import("./About").then((m) => ({ default: m.Keys }))) },
  { id: "about", label: "关于", icon: <Info />, group: "系统", load: lazy(() => import("./About")) },
];

// 我的栏: 左列表右详情 (#/me/<页>); 手机进子页
export default function MeArea({ loc, layout }: AreaProps) {
  const user = useUser();
  const face = useMyFace();
  const admin = user?.role === "owner" || user?.role === "admin";
  const owner = user?.role === "owner";
  const ws = useManagesWorkspace();
  const pages = PAGES.filter((p) => (!p.admin || admin) && (!p.owner || owner) && (!p.ws || ws));
  const current = pages.find((p) => p.id === loc.path[0]) ?? (layout === "narrow" ? null : pages[0]!);
  const listed = pages.filter((p) => !p.hidden);
  const groups = [...new Set(listed.map((p) => p.group))];

  const list = (
    <div className="flex h-full flex-col overflow-y-auto">
      <PageHeader title="我的" />
      <a href={link("me", "profile")} className="mx-3 mt-3 flex items-center gap-3 rounded-xl border border-border bg-card p-3 hover:bg-muted">
        <UserAvatar id={face} name={user?.display ?? ""} size="lg" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-foreground">{user?.display}</span>
          <span className="block truncate text-xs text-muted-foreground">
            @{user?.name} · <LinkText />
          </span>
        </span>
        <ChevronRight className="size-4 text-muted-foreground" />
      </a>
      {groups.map((g) => (
        <section key={g} className="px-3 pt-4">
          <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{g}</h3>
          <ul className="flex flex-col">
            {listed
              .filter((p) => p.group === g)
              .map((p) => (
                <li key={p.id}>
                  <a href={link("me", p.id)} className={`flex items-center gap-3 rounded-lg px-2 py-2 text-sm [&_svg]:size-4 ${current?.id === p.id ? "bg-accent text-foreground" : "text-foreground hover:bg-muted"}`}>
                    {p.icon}
                    <span className="flex-1">{p.label}</span>
                    {p.id === "shares" && <InboxBadge />}
                    {layout === "narrow" && <ChevronRight className="text-muted-foreground" />}
                  </a>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );

  const Page = current?.load;
  const detail = current && Page ? (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title={current.label} back={layout === "narrow" ? () => nav("me") : undefined} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`mx-auto flex w-full flex-col gap-4 p-3 pb-6 ${current.wide ? "max-w-5xl" : "max-w-2xl"}`}>
          <Suspense fallback={null}>
            <Page owner={owner} arg={loc.path[1]} />
          </Suspense>
        </div>
      </div>
    </div>
  ) : (
    <EmptyState>选一项</EmptyState>
  );
  return <TwoPane layout={layout} showDetail={Boolean(loc.path[0])} list={list} detail={detail} listWidth={300} />;
}

// 待处理的共享邀请数 (#204)
function InboxBadge() {
  const n = useShares().in.filter((s) => s.state === "pending").length;
  return n ? <span className="rounded-full bg-primary px-1.5 text-xs text-primary-foreground">{n}</span> : null;
}

const LINK_TEXT = { idle: "未连接", connecting: "连接中", online: "已连接", offline: "重连中" } as const;
function LinkText() {
  return <>{LINK_TEXT[useLinkState()]}</>;
}
