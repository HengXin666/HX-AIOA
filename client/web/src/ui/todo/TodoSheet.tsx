import { Button } from "@hx/ui/ui/button";
import type { TodoPriority, TodoState } from "@hx-aioa/protocol";
import { CornerUpLeft, ExternalLink, MessageSquare, Pencil, Plus, Star, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { chats, titleOf } from "../../core/chats";
import { storeOf, type Todo } from "../../core/todos";
import { tick } from "./actions";
import { areaOf, countdown, dueText, everyText, PRIO_LABEL, PRIOS, remindText, STATE_LABEL, STATES } from "./model";
import { TodoLine, useNow } from "./TodoLine";
import { finished, forest, TodoIndex, uid } from "./tree";
import { KitConfirm, KitSegment, KitOverlay } from "../kit";
import { NavLink } from "../../app/nav-link";
import { link } from "../../app/router";

const GITHUB = "https://github.com";

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-1.5 text-sm">
      <span className="w-16 shrink-0 text-muted-foreground">{k}</span>
      <span className="min-w-0 flex-1 break-words text-foreground">{children}</span>
    </div>
  );
}

/** 一串可点开的待办标题, 已结束的划掉。 */
function TodoLinks({ rows, onOpen }: { rows: Todo[]; onOpen: (t: Todo) => void }) {
  return (
    <span className="flex flex-col items-start gap-0.5">
      {rows.map((x) => (
        <Button key={x.id} variant="link" size="xs" className={`h-auto p-0 text-left ${finished(x) ? "text-muted-foreground line-through" : "text-foreground"}`} onClick={() => onOpen(x)}>
          {x.title}
        </Button>
      ))}
    </span>
  );
}

const fullTime = (ms: number) => new Date(ms).toLocaleString("zh-CN", { hour12: false });

/**
 * 待办详情 (对照安卓 TodoSheet): 四态切换, 优先级, 分区, 截止倒计时, 提醒, 周期, 创建时间与来源消息, 关联的 issue,
 * 父项与子项; 底部 编辑 / 撤销上次完成 / 删除。
 */
export function TodoSheet({ t, all, onClose, onEdit, onAddSub, onOpen, onJump }: { t: Todo; all: Todo[]; onClose: () => void; onEdit: () => void; onAddSub: () => void; onOpen: (t: Todo) => void; onJump?: (channel: string, seq: number) => void }) {
  const now = useNow();
  const index = new TodoIndex(all);
  const parent = index.parentOf(t);
  const kids = forest(all.filter((x) => index.parentOf(x) && uid(index.parentOf(x)!) === uid(t)), all, index).map((n) => ({ ...n, above: undefined }));
  const group = chats.meta(t.channel);
  const every = everyText(t.every);
  // 先后依赖 (#1100): 它等的前置, 与等它的后续 (同群)
  const same = all.filter((x) => x.channel === t.channel);
  const pre = (t.after ?? []).flatMap((id) => same.filter((x) => x.id === id));
  const post = same.filter((x) => x.after?.includes(t.id));
  const setState = (s: TodoState) => (s === "done" ? void tick(t, true) : void storeOf(t).setState(t, s));
  const setPrio = (p: TodoPriority) => void storeOf(t).save({ ...storeOf(t).draftOf(t), prio: p }, false);
  const star = () => void storeOf(t).save({ ...storeOf(t).draftOf(t), star: t.star ? undefined : true }, false);
  return (
    <KitOverlay
      open
      onClose={onClose}
      kind="drawer"
      title={
        <span className={`flex items-start gap-2 pr-6 ${finished(t) ? "text-muted-foreground line-through" : ""}`}>
          <button type="button" aria-label={t.star ? "取消重点" : "标为重点"} onClick={star} className="mt-1 shrink-0">
            <Star className={`size-4 ${t.star ? "fill-current text-warning" : "text-muted-foreground"}`} />
          </button>
          <span className="break-words">{t.title}</span>
        </span>
      }
      description={group ? titleOf(group) : t.channel}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {t.prevDue !== undefined && (
            <Button size="sm" variant="ghost" onClick={() => void storeOf(t).undoRoll(t)}>
              <CornerUpLeft />
              撤销上次完成, 截止退回 {dueText(t.prevDue, now)}
            </Button>
          )}
          <KitConfirm
            trigger={
              <Button variant="ghost" size="sm">
                <Trash2 />
                删除
              </Button>
            }
            title="删除这条待办?"
            description={kids.length ? "子项不会一起删, 会升为独立待办。" : undefined}
            action="删除"
            danger
            onConfirm={() => {
              onClose();
              return storeOf(t).remove(t);
            }}
          />
          <Button size="sm" className="ml-auto" onClick={onEdit}>
            <Pencil />
            编辑
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4 pb-4">
        <KitSegment label="状态" fill value={finished(t) ? "done" : t.state} onChange={setState} options={STATES.map((s) => ({ value: s, label: STATE_LABEL[s] }))} />
        <KitSegment label="优先级" fill value={String(t.prio)} onChange={(v) => setPrio(Number(v) as TodoPriority)} options={PRIOS.map((p) => ({ value: String(p), label: PRIO_LABEL[p] }))} />
        {t.note && <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-sm text-foreground">{t.note}</p>}
        <div className="divide-y divide-border/60">
          <Row k="分区">{areaOf(t)}</Row>
          {t.due !== undefined && (
            <Row k="截止">
              {dueText(t.due, now)}
              {!finished(t) && <span className={`ml-2 ${countdown(t.due, now)[1] ? "text-destructive" : "text-muted-foreground"}`}>{countdown(t.due, now)[0]}</span>}
            </Row>
          )}
          {t.remind !== undefined && (
            <Row k="提醒">
              {remindText(t.remind)}
              {t.alarm ? ", 手机响铃" : ""}
            </Row>
          )}
          {every && (
            <Row k="周期">
              {every}
              {t.runs ? <span className="ml-2 text-muted-foreground">已完成 {t.runs} 次</span> : null}
            </Row>
          )}
          <Row k="创建">{fullTime(t.created)}</Row>
          {t.doneAt && finished(t) && <Row k="完成">{fullTime(t.doneAt)}</Row>}
          {t.repo && (
            <Row k="关联">
              <a href={t.issue ? `${GITHUB}/${t.repo}/issues/${t.issue}` : `${GITHUB}/${t.repo}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-2 hover:underline">
                {t.repo}
                {t.issue ? `#${t.issue}` : ""}
                <ExternalLink className="size-3" />
              </a>
              {t.gh && <span className="ml-2 text-muted-foreground">{t.gh.state === "closed" ? "已关闭" : "开放中"}{t.gh.comments ? `, ${t.gh.comments} 条评论` : ""}</span>}
            </Row>
          )}
          {pre.length > 0 && (
            <Row k="前置">
              <TodoLinks rows={pre} onOpen={onOpen} />
            </Row>
          )}
          {post.length > 0 && (
            <Row k="解锁">
              <TodoLinks rows={post} onOpen={onOpen} />
            </Row>
          )}
          {parent && (
            <Row k="上级">
              <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => onOpen(parent)}>
                {parent.title}
              </button>
            </Row>
          )}
        </div>
        <section className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-medium text-foreground">子项{kids.length ? ` ${index.progress(t)[0]}/${index.progress(t)[1]}` : ""}</h4>
            <Button size="xs" variant="ghost" onClick={onAddSub}>
              <Plus />
              加子项
            </Button>
          </div>
          {kids.map((k) => (
            <TodoLine key={uid(k.t)} n={k} open={onOpen} opts={{}} now={now} />
          ))}
        </section>
        {/* 来源消息是链接 (中键新标签页, #856); 给了 onJump 的看板才显示 */}
        {t.src && onJump && (
          <Button size="sm" variant="ghost" className="self-start" asChild>
            <NavLink href={link("chat", t.channel, String(t.src))} onNav={onClose}>
              <MessageSquare />
              跳到来源消息
            </NavLink>
          </Button>
        )}
      </div>
    </KitOverlay>
  );
}
