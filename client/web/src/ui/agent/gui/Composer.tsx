import type { AgFsEntry } from "@hx-aioa/protocol";
import { ComposerActivity, ComposerMeters, ComposerSelect, ContextLeft, PromptInput, type AgentMessage, type PromptSuggestion } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { File, Folder, GitBranch, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { kitToast } from "../../kit/feedback";
import { promptHistory, stepHistory, type HistoryPos } from "../../../agentgui/find";
import { MENTION_MAX, modeZh, TXT_MODE } from "../../../agentgui/constants";
import { fileBlock, PROMPT_MAX_CHARS, PROMPT_WARN_CHARS, promptTooLong } from "../../../agentgui/attach";
import { modePicker, pick, slashItems } from "../../../agentgui/options";
import { TXT_WAIT_PLACEHOLDER } from "../../../agentgui/perm-text";
import { agDrafts, agPrefs, key } from "../../../agentgui/prefs";
import { isMac } from "../../../agentgui/keybindings";
import { SEND_KEY } from "../../../agentgui/send-key";
import type { View } from "../../../agentgui/reduce";
import type { ContentBlock, SessionInfo } from "../../../agentgui/types";
import { useGui } from "./ctx";
import { useConn } from "../../../agentgui/hooks";
import { issueQuery } from "../../../agentgui/issue-mention";
import { useIssueMentions } from "./issue/IssueMention";
import { AddDel } from "./Diff";
import { toLinks } from "./Mentions";
import { ModelMenu } from "./ModelPanel";
import { useSendKeyCapture } from "./settings/hooks";
import { LimitsChip, useLimits } from "./Limits";

const LOCAL_CMDS = [{ value: "model", label: "/model", description: "换模型 (本端打开模型选择)" }];

type Props = {
  view: View;
  info?: SessionInfo;
  messages: AgentMessage[];
  running: boolean;
  startedAt?: number;
  activity?: string;
  /** 有审批卡在等 (原名沿用): 只改提示; 打的字照常排队, 不再 "拒绝并说明" 打断这一轮 */
  rejecting: boolean;
  disabled?: string;
  narrow: boolean;
  top?: ReactNode;
  /** 有值时输入框换成它 (子会话的只读条, 编排 #192) */
  readOnly?: ReactNode;
  onSend: (blocks: ContentBlock[]) => void;
  /** 运行中 mod+回车: 直接插话 (t3code 的 mod+enter 发送替代), 不进队列 */
  onSteer?: (blocks: ContentBlock[]) => void;
  onStop: () => void;
  /** 已不用: 审批只从卡片按钮回答 (t3code 同); 留着兼容 Session 传参 */
  onRejectSay?: (text: string) => void;
  onOpenContext: () => void;
  onOpenTrajectory: () => void;
  draftRef?: React.MutableRefObject<((t: string) => void) | null>;
};

// 输入区照 HX-UI 会话示例: 生成中的活动条, PromptInput (框里: 权限 …… 模型 强度 · 发送), 框下一行 (分支 · 改动 …… 指标 | 上下文)
export function Composer(p: Props) {
  const { view, info, messages, running, rejecting, disabled, narrow, onSend, onStop, draftRef } = p;
  const { conn, sid, host, cmd, openRight } = useGui();
  const k = key(host, sid);
  const [text, setText] = useState(() => agDrafts.get(k));
  const [modelOpen, setModelOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // @#号 引用 issue (#221): 探针有 issue 能力才开
  const caps = useConn(host).caps;
  const issues = useIssueMentions(conn, sid, Boolean(caps?.issue));
  // 设置里的发送键 (回车 / 多行时 Ctrl+回车 / 总是 Ctrl+回车): 该换行时拦下回车
  const sendKeyCapture = useSendKeyCapture();
  // 运行中按 mod+回车 (发送键不是 mod+回车时): 这条直接插话
  const keyCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    const mod = isMac() ? e.metaKey : e.ctrlKey;
    if (running && p.onSteer && t.tagName === "TEXTAREA" && e.key === "Enter" && mod && !e.shiftKey && !e.nativeEvent.isComposing && agPrefs.get().sendKey !== SEND_KEY.mod && text.trim()) {
      e.preventDefault();
      e.stopPropagation();
      const long = promptTooLong(text.trim());
      if (long) return void kitToast.error(long);
      const t = text.trim();
      const steer = p.onSteer;
      edit("");
      void issues
        .blocks(t)
        .then((refs) => steer([{ type: "text", text: t }, ...toLinks(t, info?.cwd), ...refs]))
        .catch((err: Error) => (kitToast.error(err.message), edit(t)));
      return;
    }
    sendKeyCapture(e);
  };
  // 额度 / 速率限制: Agent 报的或本机 magpie 的, 都没有不显示
  const limits = useLimits(view, info, !disabled);
  const mode = modePicker(view, info);
  const focus = () => requestAnimationFrame(() => box.current?.querySelector("textarea")?.focus());

  const edit = (v: string) => {
    setText(v);
    agDrafts.set(k, v);
  };

  // 提示词历史 (t3code composerPromptHistory): 输入框空着按 上 取回这个会话发过的话, 再按往前, 下 往后
  const history = useMemo(() => promptHistory(view.turns), [view.turns]);
  const recall = useRef<HistoryPos>(null);
  const histRef = useRef({ history, text });
  histRef.current = { history, text };
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = (e: KeyboardEvent) => {
      const ta = e.target as HTMLTextAreaElement;
      if (ta.tagName !== "TEXTAREA" || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      // 带修饰键的留给快捷键 (alt+上 是编辑排队消息), @ / 命令候选打开时留给候选
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing || ta.getAttribute("aria-expanded") === "true") return;
      const { history: h, text: cur } = histRef.current;
      const back = e.key === "ArrowUp";
      // 多行时光标不在第一 / 最后一行, 方向键照常移动光标
      if (back ? cur.slice(0, ta.selectionStart).includes("\n") : cur.slice(ta.selectionEnd).includes("\n")) return;
      const step = stepHistory(back ? "back" : "forward", h, recall.current, cur);
      if (!step) return;
      e.preventDefault();
      recall.current = step.pos;
      edit(step.text);
      requestAnimationFrame(() => ta.setSelectionRange(step.text.length, step.text.length));
    };
    el.addEventListener("keydown", on);
    return () => el.removeEventListener("keydown", on);
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!draftRef) return;
    draftRef.current = (t) => {
      setText((v) => {
        const n = v ? `${v} ${t}` : t;
        agDrafts.set(k, n);
        return n;
      });
      focus();
    };
    return () => {
      draftRef.current = null;
    };
  }, [draftRef, k]);

  const setMode = (v: string) => mode && void pick(conn, sid, mode, v, info?.state).catch((e: Error) => kitToast.error(e.message));

  // 快捷键发来的命令: 停止, 轮换权限模式, 打开模型菜单, 暂存 / 取回 (t3code 的 composer.stash)
  useEffect(
    () =>
      cmd.on((c) => {
        if (c === "turn.stop" && running) onStop();
        else if (c === "modelPicker.toggle") setModelOpen((v) => !v);
        else if (c === "composer.mode" && mode && mode.choices.length > 1) {
          const i = mode.choices.findIndex((x) => x.value === mode.current);
          setMode((mode.choices[(i + 1) % mode.choices.length] as { value: string }).value);
        } else if (c === "composer.stash") {
          if (text.trim()) {
            agPrefs.push(k, text);
            edit("");
            kitToast.success("已暂存, 再按一次取回");
          } else {
            const v = agPrefs.pop(k);
            if (v === undefined) kitToast.info("没有暂存的草稿");
            else edit(v);
          }
          focus();
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cmd, running, mode, text, k],
  );

  // @ 文件: 一层一层走探针的 fs/tree, 只在会话工作目录内
  // @# 开头找 issue; @ 后还没打字时文件后面带几个最近的 issue
  const mentions = async (q: string): Promise<PromptSuggestion[]> => {
    const iq = issueQuery(q);
    if (iq !== null) return issues.suggest(iq);
    const [found, peek] = await Promise.all([fileMentions(q), q ? [] : issues.suggest("", true)]);
    return [...found, ...peek];
  };
  const fileMentions = async (q: string): Promise<PromptSuggestion[]> => {
    const cut = q.lastIndexOf("/");
    const dir = cut < 0 ? "" : q.slice(0, cut);
    const name = (cut < 0 ? q : q.slice(cut + 1)).toLowerCase();
    const r = await conn.hx<{ entries: AgFsEntry[] }>("fs/tree", { sid, path: dir || undefined }).catch(() => ({ entries: [] as AgFsEntry[] }));
    return r.entries
      .filter((e) => !name || e.name.toLowerCase().includes(name))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(name)) - Number(a.name.toLowerCase().startsWith(name)) || Number(b.dir) - Number(a.dir))
      .slice(0, MENTION_MAX)
      .map((e) => {
        const path = dir ? `${dir}/${e.name}` : e.name;
        return { value: e.dir ? `${path}/` : path, label: e.dir ? `${e.name}/` : e.name, description: dir || undefined, icon: e.dir ? <Folder /> : <File /> };
      });
  };

  const submit = (raw: string, files: File[]) => {
    const t = raw.trim();
    if (disabled) return;
    if (!t && files.length === 0) return;
    // /model: 打开模型选择, 不发给 Agent
    if (t === "/model" && !view.commands.some((x) => x.name.replace(/^\/+/, "") === "model")) {
      edit("");
      return setModelOpen(true);
    }
    const long = promptTooLong(t);
    if (long) return void kitToast.error(long);
    void Promise.all([Promise.all(files.map(fileBlock)), issues.blocks(t)])
      .then(([blocks, refs]) => {
        onSend([...(t ? [{ type: "text", text: t } as ContentBlock] : []), ...blocks, ...toLinks(t, info?.cwd), ...refs]);
        edit("");
      })
      // 输入框已清空, 发不出去就把字放回去
      .catch((e: Error) => (kitToast.error(e.message), edit(raw)));
  };

  const modes = mode?.choices.map((c) => ({ value: c.value, label: modeZh(c.value, c.name)?.name ?? c.name, description: modeZh(c.value, c.name)?.description ?? c.description, icon: <ShieldCheck /> })) ?? [];
  const modeSelect = mode && <ComposerSelect label={!mode.name || /^mode$/i.test(mode.name) ? TXT_MODE : mode.name} options={modes} value={mode.current} onValueChange={setMode} sheet={narrow} iconOnly={narrow} />;
  const stashed = agPrefs.stash(k).length;
  // 本端内置命令 (t3code /model): Agent 自己没有同名命令时才加
  const commands = useMemo(() => {
    const own = slashItems(view.commands);
    const extra = LOCAL_CMDS.filter((b) => !own.some((o) => o.value === b.value));
    return [...own, ...extra];
  }, [view.commands]);
  const modelMenu = <ModelMenu view={view} info={info} sheet={narrow} open={modelOpen} onOpenChange={setModelOpen} />;

  return (
    <div ref={box} onKeyDownCapture={keyCapture} className={`mx-auto w-full max-w-[var(--ag-content-w,48rem)] px-3 sm:px-4 ${narrow ? "pb-[max(0.5rem,env(safe-area-inset-bottom))]" : "pb-3"}`}>
      {p.top}
      {running && <ComposerActivity startedAt={p.startedAt} activity={p.activity} escHint={!narrow} onOpen={p.onOpenTrajectory} className="mb-1" />}
      {p.readOnly ?? (
      <PromptInput
        value={text}
        onValueChange={edit}
        onSubmit={submit}
        busy={running && !text.trim()}
        onStop={onStop}
        disabled={Boolean(disabled)}
        // 任意文件都能附: Agent 不收图片 / 内嵌资源时探针把它存成文件或展开成文字, 换成带路径的一句话 (t3code 同)
        attachments
        collapsible={narrow}
        commands={commands}
        mentions={mentions}
        placeholder={disabled ?? (rejecting ? TXT_WAIT_PLACEHOLDER : "说点什么, / 看命令, @ 引用文件, @# 引用 issue")}
        busyPlaceholder={rejecting ? TXT_WAIT_PLACEHOLDER : "运行中, 回车会排在这一轮之后"}
        toolbar={
          narrow ? (
            <>
              {modelMenu}
              {modeSelect}
            </>
          ) : (
            modeSelect
          )
        }
        status={narrow ? undefined : modelMenu}
      />
      )}
      <div data-slot="composer-footer" className="flex min-w-0 items-center gap-1 px-1 pt-1">
        {!narrow && info?.branch && (
          <span className="inline-flex h-7 max-w-40 min-w-0 shrink-0 items-center gap-1 px-1.5 text-[13px] text-muted-foreground [&_svg]:size-3.5" title={info.branch}>
            <GitBranch className="shrink-0" />
            <span className="truncate">{info.branch}</span>
          </span>
        )}
        {!narrow && (info?.adds || info?.dels) ? (
          <Button size="xs" variant="ghost" className="h-7 rounded-full px-2" onClick={() => openRight("changes")} title="打开改动 (mod+d)">
            <AddDel add={info.adds ?? 0} del={info.dels ?? 0} />
          </Button>
        ) : null}
        {text.length > PROMPT_WARN_CHARS && (
          <span role="status" className={`num shrink-0 px-1.5 text-xs ${text.length > PROMPT_MAX_CHARS ? "text-destructive" : "text-warning"}`}>
            {text.length.toLocaleString()} / {PROMPT_MAX_CHARS.toLocaleString()} 字
          </span>
        )}
        {stashed > 0 && (
          <span className="shrink-0 px-1.5 text-xs text-muted-foreground" title="mod+s 取回">
            暂存 {stashed}
          </span>
        )}
        <ComposerMeters messages={messages} onOpenContext={p.onOpenContext} turnTime={!running} compact={narrow} sheet={narrow} className="ml-auto" />
        <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
        <ContextLeft messages={messages} onOpenContext={p.onOpenContext} compact={narrow} sheet={narrow} />
        {!narrow && limits && (
          <>
            <span aria-hidden className="h-3.5 w-px shrink-0 bg-border" />
            <LimitsChip limits={limits} />
          </>
        )}
      </div>
    </div>
  );
}
