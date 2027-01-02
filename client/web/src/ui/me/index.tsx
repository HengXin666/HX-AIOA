import { Bell, ChevronRight, Container, Database, FolderInput, HardDrive, Info, Keyboard, Megaphone, Palette, Puzzle, ScrollText, Share2, UserRound, Users, Workflow } from "lucide-react";
import { OP_PAGE_TITLE } from "@hx-aioa/protocol";
import { useShares } from "../../core/shares";
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useLinkState, useUser } from "../../app/hooks";
import { link } from "../../app/router";
import { PageHeader, TwoPane } from "../kit/Panes";
import type { AreaProps } from "../Shell";
import { KeyRound, SmilePlus } from "lucide-react";
import { PersonAvatar } from "../people/PersonAvatar";
import { AgentIcon, GithubIcon, KitQuiet } from "../kit";

// hidden: 不进列表, 只能从链接进 (个人信息页 #/me/profile/<账号>), arg 为路径第二段; wide: 内容区放宽 (插件市场的卡片网格); href: 进别的栏的整页 (Agent 能力 #/docs/agent, #1042)
type Page = { id: string; label: string; icon: ReactNode; group: string; admin?: boolean; owner?: boolean; hidden?: boolean; wide?: boolean; href?: string; load?: ComponentType<{ owner: boolean; arg?: string }> };
// 对照安卓 "我的" (docs/client/android/settings-map.md): 代理, 保活, 系统权限, APK 更新在 Web 端去掉。
// 这里只放账号与整个应用的设置; 项目, 工作区, 群的设置跟着对象走 (切换器, 群设置, #393)
const PAGES: Page[] = [
  { id: "account", label: "账号", icon: <UserRound />, group: "账号", load: lazy(() => import("./Account")) },
  { id: "github", label: "GitHub", icon: <GithubIcon />, group: "账号", load: lazy(() => import("./GithubBind")) },
  { id: "profile", label: "个人信息", icon: <UserRound />, group: "账号", hidden: true, load: lazy(() => import("./Profile")) },
  { id: "notify", label: "通知", icon: <Bell />, group: "常用", load: lazy(() => import("./Notify")) },
  { id: "look", label: "外观", icon: <Palette />, group: "常用", load: lazy(() => import("./Look")) },
  // 原型 (#2123): 头像管理策划图例, 假数据, 等点头后接后端
  { id: "avatars", label: "头像", icon: <SmilePlus />, group: "常用", load: lazy(() => import("./Avatars")) },
  { id: "sources", label: "数据源与接入", icon: <Database />, group: "数据", owner: true, load: lazy(() => import("./Sources")) },
  { id: "senders", label: "系统发送者", icon: <Megaphone />, group: "数据", owner: true, load: lazy(() => import("./Senders")) },
  { id: "plugins", label: "插件", icon: <Puzzle />, group: "数据", wide: true, load: lazy(() => import("./Plugins")) },
  { id: "shares", label: "共享", icon: <Share2 />, group: "数据", load: lazy(() => import("./Shares")) },
  { id: "workflows", label: "工作流", icon: <Workflow />, group: "数据", wide: true, load: lazy(() => import("./Workflows")) },
  { id: "ctx", label: "外接令牌", icon: <KeyRound />, group: "数据", load: lazy(() => import("./ctx/CtxPage")) },
  { id: "agent-ops", label: OP_PAGE_TITLE, icon: <AgentIcon />, group: "数据", href: link("docs", "agent") },
  { id: "storage", label: "存储", icon: <HardDrive />, group: "数据", load: lazy(() => import("./Storage")) },
  { id: "members", label: "成员与邀请", icon: <Users />, group: "管理", admin: true, load: lazy(() => import("./Members")) },
  { id: "prompts", label: "提示词", icon: <ScrollText />, group: "管理", owner: true, wide: true, load: lazy(() => import("./Prompts")) },
  { id: "deploy", label: "部署", icon: <Container />, group: "管理", owner: true, load: lazy(() => import("./Deploy")) },
  // 域迁成项目 (#2541, #2601 挪进 维护 组, 对照安卓 我 → 维护 → 域迁成项目): 看计划, 执行, 结果, 回滚
  { id: "converge", label: "域迁成项目", icon: <FolderInput />, group: "维护", owner: true, load: lazy(() => import("./ConvergeMigrate")) },
  { id: "keys", label: "快捷键", icon: <Keyboard />, group: "系统", load: lazy(() => import("./About").then((m) => ({ default: m.Keys }))) },
  { id: "about", label: "关于", icon: <Info />, group: "系统", load: lazy(() => import("./About")) },
];

// 设置导航的宽度, 与 Agent GUI 设置导航 (w-52) 同宽; 右边内容占满剩下的宽度 (#393)
const NAV_WIDTH = 208;

// 我的栏: 左列表右详情 (#/me/<页>); 手机进子页
export default function MeArea({ loc, layout }: AreaProps) {
  const user = useUser();
  const admin = user?.role === "owner" || user?.role === "admin";
  const owner = user?.role === "owner";
  const pages = PAGES.filter((p) => (!p.admin || admin) && (!p.owner || owner));
  const current = pages.find((p) => p.id === loc.path[0] && !p.href) ?? (layout === "narrow" ? null : pages[0]!);
  const listed = pages.filter((p) => !p.hidden);
  const groups = [...new Set(listed.map((p) => p.group))];

  const list = (
    <div className="flex h-full flex-col overflow-y-auto">
      <PageHeader title="我的" />
      <a href={link("me", "profile")} className={`mx-2 mt-2 flex items-center gap-2.5 rounded-lg px-2 py-2 ${current?.id === "profile" ? "bg-accent" : "hover:bg-muted"}`}>
        {user && <PersonAvatar uid={user.id} name={user.display} size="default" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{user?.display}</span>
          <span className="block truncate text-xs text-muted-foreground">
            @{user?.name} · <LinkText />
          </span>
        </span>
      </a>
      {groups.map((g) => (
        <section key={g} className="px-2 pt-3">
          <h3 className="px-2 pb-1 text-xs text-muted-foreground">{g}</h3>
          <ul className="flex flex-col">
            {listed
              .filter((p) => p.group === g)
              .map((p) => (
                <li key={p.id}>
                  <a href={p.href ?? link("me", p.id)} className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm [&_svg]:size-4 ${current?.id === p.id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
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
      <PageHeader title={current.label} back={layout === "narrow" ? link("me") : undefined} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`flex w-full flex-col gap-4 p-3 pb-6 ${current.wide ? "" : "mx-auto max-w-2xl"}`}>
          <Suspense fallback={null}>
            <Page owner={owner} arg={loc.path[1]} />
          </Suspense>
        </div>
      </div>
    </div>
  ) : (
    <KitQuiet>选一项</KitQuiet>
  );
  return <TwoPane layout={layout} showDetail={Boolean(loc.path[0])} list={list} detail={detail} listWidth={NAV_WIDTH} />;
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
