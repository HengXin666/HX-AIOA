import {
  CONTEXT_DIR,
  CONTEXT_FILE,
  CONTEXT_MODE_LABEL,
  CONTEXT_REASON_MAX,
  INHERIT_LEVEL_LABEL,
  PATH_CHAT_CONTEXT,
  PATH_CHAT_CONTEXT_SKILL,
  contextReloadCmd,
  contextSkillName,
  POINT_INFO_CONTEXT,
  type ContextLevel,
  type ContextSaveReply,
  type ContextSkillBundle,
  type ContextView,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { Download, FolderLock, GitCompare, History, PackageOpen, ScrollText, Users } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, fill } from "../../../core/auth";
import { shortTime } from "../../ChatList";
import { KitBlock, KitError, KitLoading, KitQuiet, KitRow, KitRowGroup, KitSegment, KitStats, KitTable, KitCopy, kitToast, type KitBadge } from "../../kit";

// 共享上下文子页 (#2127, 切点 ui.chat.info.context): 文件页 (作用域文件, #2263) 规章组的 context/SKILL.md 点进来; 生效内容逐节看出处, 最近一次变更的增删行与影响, 谁装了哪一版, 修订历史, 编辑 (必须写理由)
const SAVE = "保存新版";
const NO_REASON = "写一句为什么改, 会记进修订历史";
const lvl = (l: ContextLevel) => INHERIT_LEVEL_LABEL[l];

export function useContextView(channel: string) {
  const [view, setView] = useState<ContextView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    setErr(null);
    void api<ContextView>(fill(PATH_CHAT_CONTEXT, channel))
      .then(setView)
      .catch((e: Error) => setErr(e.message));
  }, [channel]);
  useEffect(load, [load]);
  return { view, setView, err, load };
}

/** 作用域文件页里 context/SKILL.md 那一行: 版本与谁还没重载, 点开进子页。 */
export function ContextDirRow({ href, view, title = `${CONTEXT_DIR}/`, badges }: { href: string; view: ContextView | null; title?: string; badges?: KitBadge[] }) {
  const sub = !view ? "群绑定的活规章: 任何人可改, 改了 Agent 必须重载" : view.sha ? `v${view.rev} · ${view.impact.acked}/${view.impact.agents} 个 Agent 已重载${view.impact.behind ? ` · ${view.impact.behind} 个待重载` : ""}` : "还没有内容, 点开写第一版";
  return <KitRow title={title} sub={sub} badges={badges} media={<FolderLock />} icon href={href} tone={view?.impact.behind ? "warning" : undefined} attrs={{ "data-context-dir": "1" }} lines={1} />;
}

function Lines({ added, removed }: { added: string[]; removed: string[] }) {
  if (!added.length && !removed.length) return <p className="text-xs text-muted-foreground">这一版只改了空行</p>;
  return (
    <div className="flex flex-col gap-0.5 font-mono text-xs" data-context-diff="1">
      {added.map((l, i) => (
        <span key={`a${i}`} className="text-sem-success">{`+ ${l}`}</span>
      ))}
      {removed.map((l, i) => (
        <span key={`r${i}`} className="text-sem-danger">{`- ${l}`}</span>
      ))}
    </div>
  );
}

function Editor({ channel, view, onSaved }: { channel: string; view: ContextView; onSaved: (v: ContextView) => void }) {
  const mine = view.layers.filter((l) => l.editable);
  const [level, setLevel] = useState<ContextLevel | null>(mine.find((l) => l.level === "room")?.level ?? mine[0]?.level ?? null);
  const layer = view.layers.find((l) => l.level === level);
  const [text, setText] = useState(layer?.text ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(view.layers.find((l) => l.level === level)?.text ?? ""), [level, view]);
  if (!mine.length || !layer) return <p className="text-xs text-muted-foreground">你不能改这里的任何一层</p>;
  const save = () => {
    setBusy(true);
    void api<ContextSaveReply>(fill(PATH_CHAT_CONTEXT, channel), { method: "PUT", body: JSON.stringify({ level, text, reason }) })
      .then((r) => {
        kitToast.success(r.changed ? `已存第 ${r.revision?.rev} 版, 群里的 Agent 下一轮重载` : "没有变化, 没写新版");
        setReason("");
        onSaved(r.view);
      })
      .catch((e: Error) => kitToast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="flex flex-col gap-2" data-context-editor="1">
      {mine.length > 1 && <KitSegment label="改哪一层" value={level} onChange={setLevel} options={mine.map((l) => ({ value: l.level, label: lvl(l.level) }))} />}
      <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} aria-label={`${lvl(layer.level)}层 ${CONTEXT_FILE}`} placeholder={"## 能做\n- ...\n## 不能做\n- ...\n## 交付标准 (锁定)\n- ..."} className="font-mono text-xs" />
      <p className="text-xs text-muted-foreground">用 "## 标题" 分节; 标题带 (锁定) 的节下层只读。保存后群里的 Agent 装载时只拿增删行。</p>
      <div className="flex gap-2">
        <Input value={reason} maxLength={CONTEXT_REASON_MAX} onChange={(e) => setReason(e.target.value)} placeholder={NO_REASON} aria-label="改动理由" />
        <Button size="sm" disabled={busy || !reason.trim()} onClick={save}>
          {busy ? "正在保存" : SAVE}
        </Button>
      </div>
    </div>
  );
}

// 导出 skill 包 (#2191): 取服务端合好的两份文件, 各存一份到本机; 放进 <skills 目录>/<名>/ 就能装
function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function SkillExport({ channel, view }: { channel: string; view: ContextView }) {
  const [busy, setBusy] = useState(false);
  const name = contextSkillName(channel);
  const pull = () => {
    setBusy(true);
    void api<ContextSkillBundle>(fill(PATH_CHAT_CONTEXT_SKILL, channel))
      .then((b) => {
        for (const f of b.files) save(f.path, f.text);
        kitToast.success(`已导出 ${b.name} v${b.rev}: ${b.files.map((f) => f.path).join(", ")}`);
      })
      .catch((e: Error) => kitToast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <KitBlock title="给其他 Agent 复用" icon={<PackageOpen />} hint={`skill 名 ${name}`}>
      <p className="text-xs text-muted-foreground">{`导出成标准 skill 包 (SKILL.md 与 manifest.json), 放进 Claude Code, Codex 等任意 Agent 的 skills 目录 ${name}/ 下就能装; 规章变了重新导出, 同一版导出的文件逐字节相同。`}</p>
      <div className="flex flex-wrap items-center gap-2" data-context-skill="1">
        <Button size="sm" variant="outline" disabled={busy || !view.sha} onClick={pull}>
          <Download /> 导出 skill 包
        </Button>
        <KitCopy value={contextReloadCmd(channel).replace("<本目录的上一级>", ".claude/skills")} label="复制命令" mono field />
      </div>
    </KitBlock>
  );
}

/** 子页 context: 共享上下文/SKILL.md 的预览, 变更与影响, 装载回执, 修订历史与编辑。 */
export function ContextPage({ channel }: { channel: string }) {
  const { view, setView, err, load } = useContextView(channel);
  if (err) return <KitError onRetry={load}>{err}</KitError>;
  if (!view) return <KitLoading />;
  const { impact, last } = view;
  return (
    <div className="flex flex-col gap-4" data-point={POINT_INFO_CONTEXT}>
      <p className="text-xs text-muted-foreground tabular-nums">{`${CONTEXT_DIR}/${CONTEXT_FILE} · 纯 Markdown, 存在本群网盘目录, 拷走照样能用 · 层: ${view.layers.map((l) => `${lvl(l.level)} v${l.rev}`).join(" > ")}`}</p>
      <KitStats
        items={[
          { label: "生效版本", value: view.sha ? `v${view.rev}` : "空" },
          { label: "群里的 Agent", value: impact.agents },
          { label: "已重载", value: impact.acked, tone: "success" },
          { label: "待重载", value: impact.behind, tone: impact.behind ? "warning" : "default" },
        ]}
      />
      <KitBlock title="生效内容" icon={<ScrollText />} hint={view.sha ? `指纹 ${view.sha}` : undefined}>
        {view.sections.length ? (
          <>
            <KitRowGroup empty={false}>
              {view.sections.map((s) => (
                <KitRow key={s.key || "_"} size="sm" lines={1} title={s.key || "导语"} sub={`来自${lvl(s.level)}层 v${s.rev}${s.locked ? " · 锁定, 下层只读" : ""}${s.blocked.length ? ` · ${s.blocked.map((b) => INHERIT_LEVEL_LABEL[b]).join(" ")}层想改被挡` : ""}`} tone={s.locked ? "primary" : undefined} />
              ))}
            </KitRowGroup>
            <div className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs" data-context-text="1">
              {view.text}
            </div>
          </>
        ) : (
          <KitQuiet icon={<ScrollText />}>还没有共享上下文, 在下面写第一版</KitQuiet>
        )}
      </KitBlock>
      <SkillExport channel={channel} view={view} />
      {last && (
        <KitBlock title="最近变更与影响" icon={<GitCompare />} hint={`${lvl(last.level)}层 第 ${last.rev} 版 · ${last.by.name} · ${shortTime(last.at)}`}>
          <p className="text-sm">{last.reason}</p>
          <Lines added={last.lines.added} removed={last.lines.removed} />
          <p className="text-xs text-muted-foreground">{`影响: 本群 ${impact.agents} 个 Agent, ${impact.behind} 个下一轮装载时会收到这些增删行`}</p>
        </KitBlock>
      )}
      <KitBlock title="谁装了哪一版" icon={<Users />} count={view.acks.length}>
        {view.acks.length ? (
          <KitTable
            cols={["Agent", "版本", "方式", "时间", "状态"]}
            rows={view.acks.map((a) => [a.name, `v${a.rev}`, CONTEXT_MODE_LABEL[a.mode], shortTime(a.at), a.current ? "已是最新" : "落后, 待重载"])}
          />
        ) : (
          <p className="text-xs text-muted-foreground">还没有 Agent 装载过; Agent 运行 hxaioa ctx context {channel} 装载并自动回执</p>
        )}
      </KitBlock>
      <KitBlock title="修订历史" icon={<History />} count={view.history.length}>
        {view.history.length ? (
          <KitRowGroup empty={false}>
            {view.history.map((r) => (
              <KitRow key={`${r.scope}-${r.rev}`} size="sm" lines={1} title={r.reason} sub={`${lvl(r.level)}层 第 ${r.rev} 版 · ${r.by.name} · +${r.added} -${r.removed} · ${shortTime(r.at)}`} />
            ))}
          </KitRowGroup>
        ) : (
          <p className="text-xs text-muted-foreground">还没有修订</p>
        )}
      </KitBlock>
      <KitBlock title="编辑" icon={<FolderLock />}>
        <Editor channel={channel} view={view} onSaved={setView} />
      </KitBlock>
    </div>
  );
}
