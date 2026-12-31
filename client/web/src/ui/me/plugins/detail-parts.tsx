import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Bot, Info, LayoutGrid, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import * as plugins from "../../../core/plugins";
import { NavLink } from "../../../app/nav-link";
import { budgetText, mountRows, permRows } from "./detail-model";
import { DefaultOn } from "./DefaultOn";
import { Trust } from "./Trust";
import { KitBlock, KitNotice, KitQuiet, KitRow, KitRowGroup } from "../../kit";

// 详情页的小部件: 提示条 (转给 KitNotice), 操作按钮, 挂载点 / 权限两个页签, 概览里的 Agent 一段

export function Note({ children }: { children: ReactNode }) {
  return (
    <KitNotice tone="muted" icon={<Info />}>
      {children}
    </KitNotice>
  );
}

export function Act({
  icon,
  children,
  onClick,
  disabled,
  danger,
  href,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  // 去别的页面时给站内地址, 按钮是链接 (中键新标签页, #856)
  href?: string;
}) {
  if (href)
    return (
      <Button size="sm" variant="outline" asChild className="self-start">
        <NavLink href={href}>
          {icon}
          {children}
        </NavLink>
      </Button>
    );
  return (
    <Button size="sm" variant="outline" disabled={disabled} onClick={onClick} className={`self-start ${danger ? "text-destructive" : ""}`}>
      {icon}
      {children}
    </Button>
  );
}

/** 挂载点页签: 插件出现在哪 (插槽外框名, 工作台面板, 命令, 主题), 右侧灰字是位置 */
export function MountsTab({ d }: { d: plugins.Detail }) {
  const rows = mountRows(d.manifest);
  if (!rows.length) return <KitQuiet icon={<LayoutGrid />}>这个插件不在界面上露面, 在内核里工作。</KitQuiet>;
  return (
    <KitRowGroup inset={false}>
      {rows.map((r) => (
        <KitRow key={r.key} size="sm" title={r.title} sub={r.sub} value={r.where} attrs={{ "data-plugin-mount": r.key }} />
      ))}
    </KitRowGroup>
  );
}

type PermsProps = { d: plugins.Detail; item: plugins.PluginItem; busy: boolean; onAllow: () => void; onChanged: () => void };

/** 权限页签: 声明的权限 (高危在前), 额度与监听事件; 管理员放行, 始终信任, 成员默认启用也在这里 (都是 "信不信它" 的事) */
export function PermsTab({ d, item, busy, onAllow, onChanged }: PermsProps) {
  const m = d.manifest;
  const rows = permRows(m);
  const budget = budgetText(m);
  const listens = m.listens ?? [];
  const devPlugin = Boolean(d.allowed?.dev && d.admin);
  return (
    <div className="flex flex-col gap-5">
      {rows.length ? (
        <KitRowGroup inset={false}>
          {rows.map((r) => (
            <KitRow key={r.key} size="sm" icon media={r.risky ? <ShieldAlert /> : <ShieldCheck />} title={r.text} sub={r.key} value={r.risky ? "高危" : "普通"} tone={r.risky ? "warning" : "muted"} attrs={{ "data-plugin-perm": r.key }} />
          ))}
        </KitRowGroup>
      ) : (
        <KitQuiet icon={<ShieldCheck />}>不要任何权限。</KitQuiet>
      )}
      {(budget || listens.length > 0) && (
        <KitBlock title="额度与事件">
          <KitRowGroup inset={false}>
            {budget && <KitRow size="sm" title="请求额度" sub={budget} lines={2} />}
            {listens.length > 0 && <KitRow size="sm" title="监听事件" below={<Codes list={listens} />} />}
          </KitRowGroup>
        </KitBlock>
      )}
      {devPlugin ? (
        <Note>{d.foreign ? "别人开发中: 别的管理员在开发模式下装的本地插件。" : "开发中: 开发模式装的本地插件, 只有你看得到。"}</Note>
      ) : (
        d.admin && (
          <KitBlock title="管理员" hint={d.allowed?.risky?.length ? `含高危权限: ${d.allowed.risky.join(", ")}` : "放行后所有账号都能自己启用"}>
            <KitRowGroup inset={false}>
              {plugins.pending(item) ? (
                <KitRow
                  title={d.allowed ? `放行新版 v${m.version}` : `放行 v${m.version}`}
                  sub="白名单里每个插件只有一个版本。"
                  actions={
                    <Act icon={<ShieldCheck />} disabled={busy} onClick={onAllow}>
                      放行
                    </Act>
                  }
                />
              ) : (
                <KitRow title="已放行" sub="白名单里每个插件只有一个版本。" value={d.allowed ? `v${d.allowed.version}` : undefined} />
              )}
            </KitRowGroup>
          </KitBlock>
        )
      )}
      {d.trustable && <Trust d={d} onChanged={onChanged} />}
      {d.trustable && <DefaultOn d={d} onChanged={onChanged} />}
    </div>
  );
}

function Codes({ list }: { list: string[] }) {
  return (
    <span className="flex flex-wrap gap-1 pt-1">
      {list.map((x) => (
        <Badge key={x} variant="outline" className="font-mono text-[11px]">
          {x}
        </Badge>
      ))}
    </span>
  );
}

/** 概览里的 Agent 一段: 谁来跑, 多久跑一次, 一句话任务 */
export function AgentInfo({ d }: { d: plugins.Detail }) {
  const a = d.manifest.agent;
  if (!a) return null;
  const when = a.schedule ? `定时 ${a.schedule}` : a.interval ? `建议每 ${Math.round(a.interval / 60)} 分钟跑一次` : "";
  return (
    <KitBlock title="Agent" icon={<Bot />}>
      <KitRowGroup inset={false}>
        <KitRow size="sm" title={a.name} sub={[when, a.task].filter(Boolean).join(" · ") || undefined} lines={3} />
      </KitRowGroup>
    </KitBlock>
  );
}
