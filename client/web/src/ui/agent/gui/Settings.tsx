import { Button } from "@hx/ui/ui/button";
import { Keyboard, MessageSquareText, Palette, Settings2, Smartphone, Stethoscope } from "lucide-react";
import { AgentIcon } from "../../kit";
import type { ComponentType, ReactNode } from "react";
import { useConn } from "../../../agentgui/hooks";
import { Diagnostics, NotifySection } from "./Diagnostics";
import { DIAG, GUIDE, guiLink, SETTINGS } from "./parts";
import { AppearancePanel } from "./settings/Appearance";
import { ChatPanel } from "./settings/Chat";
import { Devices, PairSection } from "./settings/Devices";
import { AutoArchive, DevMock, SortSection, Watch } from "./settings/General";
import { WorktreeGc } from "./settings/WorktreeGc";
import { Instances } from "./settings/Instances";
import { KeybindingsPanel } from "./settings/Keybindings";

export { Section } from "./settings/Row";
export { PairSection };

// 设置子页 (同 t3code /settings/*: general, appearance, chat, keybindings, providers, devices, diagnostics); 路由 #/agent/gui/settings/<子页>
type Sub = { id: string; label: string; desc: string; icon: ComponentType<{ className?: string }> };
const GENERAL = "general";
export const SETTINGS_SUBS: Sub[] = [
  { id: GENERAL, label: "常规", desc: "左栏排序, 推送, 本机通知", icon: Settings2 },
  { id: "appearance", label: "外观", desc: "界面字号, 正文宽度", icon: Palette },
  { id: "chat", label: "对话", desc: "发送键, 工具调用显示, 过程展开", icon: MessageSquareText },
  { id: "keys", label: "键位", desc: "查看与修改快捷键", icon: Keyboard },
  { id: "instances", label: "Agent 实例", desc: "ACP 启动命令, 参数, 环境变量", icon: AgentIcon },
  { id: "devices", label: "设备与配对", desc: "配对这台浏览器, 管理已配对设备", icon: Smartphone },
  { id: DIAG, label: "诊断", desc: "直连与请求耗时, 导出", icon: Stethoscope },
];

function NeedHost({ host }: { host: string }) {
  return <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{host ? `${host}: 连上主机后才能改这里 (这些存在主机本地)` : "先在 设备与配对 里配对一台主机"}</p>;
}

function Panel({ id, host }: { id: string; host: string }) {
  const c = useConn(host);
  const ready = Boolean(host) && c.state === "ready";
  switch (id) {
    case "appearance":
      return <AppearancePanel />;
    case "chat":
      return <ChatPanel />;
    case "keys":
      return <KeybindingsPanel />;
    case "instances":
      return ready ? <Instances host={host} list={c.instances} /> : <NeedHost host={host} />;
    case "devices":
      return (
        <>
          <PairSection />
          {ready ? <Devices host={host} /> : <NeedHost host={host} />}
        </>
      );
    case DIAG:
      return <Diagnostics />;
    default:
      return (
        <>
          <SortSection />
          <AutoArchive />
          {ready ? <Watch host={host} settings={c.settings} /> : <NeedHost host={host} />}
          {ready && c.caps?.worktree && <WorktreeGc host={host} settings={c.settings} />}
          <NotifySection />
          {import.meta.env.DEV && <DevMock />}
        </>
      );
  }
}

function Nav({ active }: { active: string }) {
  return (
    <nav aria-label="设置分区" className="flex w-52 shrink-0 flex-col gap-0.5 border-r p-3">
      {SETTINGS_SUBS.map((s) => {
        const on = s.id === active;
        return (
          <Button key={s.id} asChild variant={on ? "secondary" : "ghost"} size="sm" className="justify-start gap-2">
            <a href={guiLink(SETTINGS, s.id)} aria-current={on ? "page" : undefined}>
              <s.icon className="size-4" />
              {s.label}
            </a>
          </Button>
        );
      })}
      <div className="flex-1" />
      <Button asChild variant="ghost" size="sm" className="justify-start text-muted-foreground">
        <a href={guiLink(GUIDE)}>使用指引</a>
      </Button>
    </nav>
  );
}

// 设置: 左边分区导航, 右边当前子页; focus 是路由里的子页 id (旧链接 settings/diag 仍到诊断)
export function SettingsPage({ host, focus }: { host: string; focus?: string }) {
  const sub = SETTINGS_SUBS.find((s) => s.id === focus) ?? (SETTINGS_SUBS[0] as Sub);
  return (
    <div className="flex min-h-0 flex-1">
      <Nav active={sub.id} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Page title={sub.label} desc={sub.desc}>
          <Panel id={sub.id} host={host} />
        </Page>
      </div>
    </div>
  );
}

function Page({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <div>
        <h2 className="text-xl font-semibold text-foreground">{title}</h2>
        <p className="text-sm text-muted-foreground">{desc}</p>
      </div>
      {children}
    </div>
  );
}
