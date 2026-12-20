import { TOPIC_LINK_KINDS, type TopicLink, type TopicLinkKind } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { LINK_KIND_TEXT, linkKindOf, linkLabel } from "../../../core/topic-model";
import { CHAT_COLUMN } from "../../chat-view/model";
import { TOPIC_POINT } from "./parts";

// 开成议题托盘的状态 (#832 §7.5): mode at = 群里 @Agent 时打开开关; pull = 右键 "拉出议题"
export type TrayDraft = { title: string; links: TopicLink[] };

const URL_OK = /^https?:\/\/\S+$/;

/**
 * 切点 ui.chat.topic.open 的 core (#832, 样图第 4 帧): 输入框上方的 开成议题 开关; 打开 (或拉出议题) 时多出 标题, 关联与 取消 / 发送并开议题。
 * 开关默认关, 每人每群记住 (调用方存); 起点之后几条, 选了几条由群流的选择态给。
 */
export function TopicTray({ mode, on, onToggle, draft, onDraft, total, chosen, repo, busy, onCancel, onSubmit }: {
  mode: "at" | "pull";
  on: boolean;
  onToggle: (on: boolean) => void;
  draft: TrayDraft;
  onDraft: (d: TrayDraft) => void;
  total: number;
  chosen: number;
  repo?: string;
  busy: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<TopicLinkKind>("url");
  const add = () => {
    const u = url.trim();
    if (!URL_OK.test(u)) return;
    if (!draft.links.some((l) => l.url === u)) onDraft({ ...draft, links: [...draft.links, { kind, url: u }] });
    setUrl("");
    setAdding(false);
  };
  const open = mode === "pull" || on;
  return (
    <div className="px-5 pt-1" data-point={TOPIC_POINT.open}>
      <div className={`${CHAT_COLUMN} flex flex-col gap-2 rounded-2xl border border-border bg-card/85 px-3.5 py-2.5 text-sm backdrop-blur-xl`} data-topic-tray={mode}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="font-semibold">{mode === "pull" ? "拉出议题" : "开成议题"}</span>
          {mode === "at" && <Switch checked={on} onCheckedChange={(c) => onToggle(c === true)} aria-label="开成议题" data-topic-switch="" />}
          <span className="min-w-0 truncate text-xs text-muted-foreground">{mode === "at" ? (on ? "@ 的这句会成为议题里第一条; 这个群记住你上次的选择" : "关着就和现在一样, 只发消息; 这个群记住你上次的选择") : "选中的消息收进议题, 原消息留在群里"}</span>
          {open && (
            <span className="ml-auto shrink-0 text-xs text-warning" data-topic-picked={chosen}>
              起点之后 {total} 条, 已选 {chosen} 条; 点勾选框去掉闲聊
            </span>
          )}
        </div>
        {open && (
          <>
            <div className="flex items-center gap-2.5">
              <span className="w-10 shrink-0 text-xs text-muted-foreground">标题</span>
              <Input value={draft.title} maxLength={200} placeholder="这件事叫什么" onChange={(e) => onDraft({ ...draft, title: e.target.value })} className="h-8" aria-label="议题标题" />
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="w-10 shrink-0 text-xs text-muted-foreground">关联</span>
              {draft.links.map((l) => (
                <Badge key={l.url} variant="secondary" className="max-w-64 gap-1">
                  <span className="truncate">{linkLabel(l)}</span>
                  <Button size="icon-xs" variant="ghost" className="-mr-1 size-4" aria-label={`去掉 ${linkLabel(l)}`} onClick={() => onDraft({ ...draft, links: draft.links.filter((x) => x.url !== l.url) })}>
                    <X />
                  </Button>
                </Badge>
              ))}
              {adding ? (
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Select value={kind} onValueChange={(v) => setKind(v as TopicLinkKind)}>
                    <SelectTrigger size="sm" className="w-24" aria-label="关联种类">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TOPIC_LINK_KINDS.map((k) => (
                        <SelectItem key={k} value={k}>
                          {LINK_KIND_TEXT[k]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    autoFocus
                    value={url}
                    placeholder="粘贴 issue / PR / 需求单 / 链接地址"
                    className="h-8 min-w-0 flex-1"
                    onChange={(e) => {
                      setUrl(e.target.value);
                      if (kind !== "req") setKind(linkKindOf(e.target.value));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.preventDefault(), add());
                      if (e.key === "Escape") (e.stopPropagation(), setAdding(false));
                    }}
                  />
                  <Button size="sm" variant="secondary" disabled={!URL_OK.test(url.trim())} onClick={add}>
                    加上
                  </Button>
                </span>
              ) : (
                <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setAdding(true)}>
                  <Plus />
                  issue / PR / 需求单 / 链接
                </Button>
              )}
              {repo && <span className="text-xs text-muted-foreground">群的 Git 项目自动带上</span>}
              <span className="ml-auto flex shrink-0 items-center gap-2">
                <Button size="sm" variant="ghost" onClick={onCancel}>
                  取消
                </Button>
                <Button size="sm" disabled={busy || !draft.title.trim() || !chosen && mode === "pull"} onClick={onSubmit} data-topic-submit="">
                  {mode === "at" ? "发送并开议题" : "开议题"}
                </Button>
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
