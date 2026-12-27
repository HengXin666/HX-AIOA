import { repoLabel, type CtxChatBot, type RepoRef } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { EXTERNAL } from "../../kit/data";
import { PersonAvatar } from "../../people/PersonAvatar";
import { AgentFace } from "../AgentFace";
import { botLabel } from "../agent-kinds";
import { useMembers } from "../info/members";
import { GitRepoIcon } from "../RepoChip";
import { errorsPanel } from "./AgentStatusBar";

// #25810 提案 HX-UI KitChatHeaderInfo (安卓同名) 的两半:
// 1) 次行 HeaderPeople: 头像叠 + "4 人 · 6 Agent" 一个按钮, 点开名单弹层 (人 / Agent 分组, 名字, 种类, 谁接入, 只在哪个议题, 整行换行不截断);
//    后面跟此刻状态一句 "8 工作中 · 2 出错", 出错用危险色可点, 点了展开底部出错面板。不再把在读机器人拼成一长串。
// 2) 右侧动作区 HeaderRepo: 仓库是 "去别处" 的动作, 跟 议题 / 待办 / 右栏 同一排、同一尺寸 (Button sm ghost), 只写仓库名, 悬停写全名与来源
export function HeaderPeople({ channel, members, bots, working, failed }: { channel: string; members?: number; bots: readonly CtxChatBot[]; working: number; failed: number }) {
  const [open, setOpen] = useState(false);
  const list = useMembers(channel, 50);
  const people = list.items;
  const faces = [...people.slice(0, 3).map((p) => ({ id: `user:${p.id}`, node: <PersonAvatar uid={p.id} name={p.display ?? p.name} size="xs" /> })), ...bots.slice(0, 2).map((b) => ({ id: b.id, node: <AgentFace channel={channel} sourceId={b.id} name={b.name} size="xs" /> }))];
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground" data-point="ui.chat.header.info">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="xs" className="-ml-2 h-6 gap-1.5 px-2 text-xs font-normal text-muted-foreground" aria-label={`成员与 Agent: ${members ?? people.length} 人, ${bots.length} 个 Agent`} data-header-people="">
            <span className="flex items-center -space-x-1.5">
              {faces.map((f) => (
                <span key={f.id} className="rounded-full ring-2 ring-sem-background">
                  {f.node}
                </span>
              ))}
            </span>
            <span className="tabular-nums">
              {members ?? people.length} 人{bots.length ? ` · ${bots.length} Agent` : ""}
            </span>
            <ChevronDown className="size-3" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="max-h-[70vh] w-96 overflow-y-auto p-1" data-header-people-pop="">
          <Section title={`成员 ${members ?? people.length}`}>
            {people.map((p) => (
              <Row key={p.id} face={<PersonAvatar uid={p.id} name={p.display ?? p.name} size="sm" />} title={p.display ?? p.name} sub={p.role === "owner" ? "群主" : p.role === "admin" ? "管理员" : "成员"} />
            ))}
          </Section>
          {bots.length > 0 && (
            <Section title={`Agent ${bots.length}`}>
              {bots.map((b) => (
                <Row key={b.id} face={<AgentFace channel={channel} sourceId={b.id} name={b.name} size="sm" />} title={b.name} sub={[botLabel(b), `${b.issuer.name} 接入`, b.topic !== undefined ? `只在议题 #${b.topic}` : ""].filter(Boolean).join(" · ")} />
              ))}
            </Section>
          )}
        </PopoverContent>
      </Popover>
      {(working > 0 || failed > 0) && (
        <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
          {working > 0 && <span className="max-sm:hidden">{working} 工作中</span>}
          {working > 0 && failed > 0 && <span aria-hidden className="max-sm:hidden">·</span>}
          {failed > 0 && (
            <Button variant="link" size="xs" className="h-auto p-0 text-xs font-medium text-sem-danger" onClick={() => errorsPanel.open()} data-header-failed="">
              {failed} 出错
            </Button>
          )}
        </span>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="py-1">
      <h4 className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">{title}</h4>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}
function Row({ face, title, sub }: { face: React.ReactNode; title: string; sub: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent">
      <span className="mt-0.5 shrink-0">{face}</span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm break-words text-foreground">{title}</span>
        <span className="text-xs break-words text-muted-foreground">{sub}</span>
      </span>
    </div>
  );
}

export function HeaderRepo({ repo }: { repo: RepoRef | null }) {
  if (!repo) return null;
  const full = repoLabel(repo.url);
  return (
    <Button asChild size="sm" variant="ghost" data-point="ui.chat.header.repo" data-header-repo="">
      <a href={repo.url} {...EXTERNAL} title={`Git 仓库 ${repo.url}`} aria-label={`Git 仓库 ${full}`}>
        <GitRepoIcon />
        {/* 窄屏只留图标, 群名不被挤 */}
        <span className="max-sm:hidden">{full.split("/").pop()}</span>
      </a>
    </Button>
  );
}
