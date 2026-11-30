import { PLUGIN_MANIFEST_FILE, type MarketSource, type PluginTrust } from "@hx-aioa/protocol";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import {
  Copy,
  Download,
  Eraser,
  ExternalLink,
  Info,
  LayoutGrid,
  MessageCircle,
  ShieldCheck,
  ShieldOff,
} from "lucide-react";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { nav } from "../../../app/router";
import * as plugins from "../../../core/plugins";
import { useSpaces } from "../../../core/spaces";
import { copyText, usePointMenu, type MenuItem } from "../../kit/PointMenu";
import { errText } from "../parts";
import { facetsOf } from "./filter";

// 插件写进工作台的来源标记, 与服务端 PLUGIN_ORIGIN 一致
const PLUGIN_ORIGIN = "plugin:";
const RAW = "https://raw.githubusercontent.com/";
const GH = "https://github.com/";
const SEP = "sep" as const;
const riskyText = (perms: string[]) => `它要这些高危权限: ${perms.join(", ")}。确认你信任它。`;

type Ask = { title: string; description: string; label: string; danger?: boolean; run: () => Promise<unknown> };

/** 插件在源里的页面: GitHub 源给仓库目录页, 别的源给它的 plugin.json。 */
export function repoLink(src: MarketSource, id: string): string {
  if (!src.url.startsWith(RAW)) return `${src.url}/${id}/${PLUGIN_MANIFEST_FILE}`;
  const [owner, repo, ref, ...dir] = src.url.slice(RAW.length).split("/");
  return `${GH}${owner}/${repo}/tree/${ref}/${[...dir, id].join("/")}`;
}

// 插件卡片右键菜单: 与会话列表 / 头像菜单同一套 PointMenu; 条目按角色与状态出, 破坏性的放最后并二次确认
export function usePluginMenu({
  admin,
  owner,
  onOpen,
  onChanged,
}: {
  admin: boolean;
  owner: boolean;
  onOpen: (id: string) => void;
  onChanged: () => void;
}): { open: (p: plugins.PluginItem) => (e: MouseEvent) => void; node: ReactNode } {
  const menu = usePointMenu();
  const { list: spaces } = useSpaces();
  const [rev, bump] = plugins.usePluginRev();
  const [trust, setTrust] = useState<Map<string, PluginTrust>>(new Map());
  const [srcs, setSrcs] = useState<MarketSource[]>([]);
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    if (owner)
      void plugins.trustList().then(
        (v) => setTrust(new Map(v.trust.map((t) => [t.id, t]))),
        () => undefined,
      );
  }, [owner, rev]);
  useEffect(() => {
    if (admin)
      void plugins.sources().then(
        (v) => setSrcs(v.sources),
        () => undefined,
      );
  }, [admin]);

  const run = (fn: () => Promise<unknown>, done?: string) =>
    fn().then(
      () => {
        if (done) toast.success(done);
        onChanged();
        bump();
      },
      (e) => toast.error(errText(e)),
    );

  const items = (p: plugins.PluginItem): MenuItem[] => {
    const id = p.id;
    const allowed = p.allowed;
    const dev = Boolean(p.dev || p.foreign || allowed?.dev);
    const agent = Boolean(facetsOf(p).agent);
    const space = spaces.find(
      (s) => s.origin === PLUGIN_ORIGIN + id || (p.installed?.space && s.id === p.installed.space),
    );
    const channel = p.installed?.channel;
    const usable = !p.foreign && Boolean(allowed || p.installed);
    const toggle = usable && !allowed?.dev && (!agent || !owner);
    const mine = owner && Boolean(allowed) && !dev;
    const t = trust.get(id);
    const src = srcs.find((s) => s.id === (p.source ?? allowed?.source));
    const risky = allowed?.risky ?? [];
    const enable = (on: boolean) => {
      if (!on) return void run(() => plugins.setEnabled(id, false), `已停用 ${p.name}`);
      const go = () => plugins.setEnabled(id, true);
      if (!risky.length) return void run(go, `已启用 ${p.name}`);
      setAsk({ title: `启用 ${p.name}?`, description: riskyText(risky), label: "启用", danger: true, run: go });
    };
    // 放行要拿详情里的 digest (第三方源) 与高危权限, 和详情页同一套
    const allow = () =>
      void plugins.detail(id).then((d) => {
        const go = () => plugins.allow(id, d.digest);
        if (!d.risky.length) return void run(go, `已放行 ${p.name}`);
        setAsk({ title: `放行 ${p.name}?`, description: riskyText(d.risky), label: "放行", danger: true, run: go });
      }, (e) => toast.error(errText(e)));
    const setTrustTo = (on: boolean, major: boolean) =>
      void run(() => plugins.setTrust(id, on, major));
    return [
      { title: `${p.name} v${p.installed?.version ?? p.version}` },
      { label: "打开详情", icon: Info, onSelect: () => onOpen(id) },
      { label: "打开空间", icon: LayoutGrid, hidden: !space, onSelect: () => space && nav("plugins", space.id) },
      { label: "打开群", icon: MessageCircle, hidden: !channel, onSelect: () => channel && nav("chat", channel) },
      SEP,
      { label: "在我的账号启用", checked: Boolean(p.enabled), hidden: !toggle, onSelect: () => enable(!p.enabled) },
      { label: "安装 (在详情里)", icon: Download, hidden: !(owner && agent && allowed && !p.installed && !dev), onSelect: () => onOpen(id) },
      {
        label: allowed ? `放行新版 v${p.version}` : `放行 v${p.version}`,
        icon: ShieldCheck,
        hidden: !(admin && !dev && plugins.pending(p)),
        onSelect: allow,
      },
      SEP,
      { label: "始终信任", checked: Boolean(t), disabled: Boolean(t?.via), hidden: !mine, onSelect: () => setTrustTo(!t, Boolean(t?.major)) },
      { label: "含大版本", checked: Boolean(t?.major), disabled: Boolean(t?.via), hidden: !mine || !t, onSelect: () => setTrustTo(true, !t?.major) },
      {
        label: "新账号/成员默认启用",
        checked: Boolean(allowed?.defaultOn),
        hidden: !mine,
        onSelect: () =>
          void run(async () => {
            const r = await plugins.setDefaultOn(id, !allowed?.defaultOn);
            toast.success(r.defaultOn ? `已打开默认启用, 给 ${r.applied} 个成员启用了` : "已关闭默认启用, 已启用的保持不变");
          }),
      },
      SEP,
      { label: "复制插件 id", icon: Copy, onSelect: () => copyText(id, "插件 id") },
      { label: "查看源码", icon: ExternalLink, hidden: !src || dev, onSelect: () => src && window.open(repoLink(src, id), "_blank", "noopener") },
      SEP,
      {
        label: "停用并清除",
        icon: Eraser,
        danger: true,
        hidden: !(p.enabled && !dev),
        onSelect: () =>
          setAsk({
            title: `停用并清除 ${p.name}?`,
            description: `在你的账号停用它, 并删掉你在它下面的全部数据 (插件数据, 设置)${owner && p.installed ? ", 一并拆掉它的群 Agent 与工作台" : ""}。删了不能恢复。`,
            label: "停用并清除",
            danger: true,
            run: () => plugins.disablePurge(id),
          }),
      },
      {
        label: "撤销放行",
        icon: ShieldOff,
        danger: true,
        hidden: !(admin && allowed && !dev),
        onSelect: () =>
          setAsk({
            title: `撤销放行 ${p.name}?`,
            description: "所有账号一起停用, 已装的一并卸掉, 数据保留。",
            label: "撤销",
            danger: true,
            run: () => plugins.revoke(id),
          }),
      },
    ];
  };

  const node = (
    <>
      {menu.node}
      {ask && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAsk(null)}
          title={ask.title}
          description={ask.description}
          tone={ask.danger ? "destructive" : "default"}
          confirmLabel={ask.label}
          onConfirm={() => run(ask.run).then(() => setAsk(null))}
        />
      )}
    </>
  );
  return { open: (p) => menu.open(() => items(p)), node };
}
