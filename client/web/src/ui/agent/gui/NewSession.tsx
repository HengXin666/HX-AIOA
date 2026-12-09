import { Button } from "@hx/ui/ui/button";
import { ComposerSelect, PromptInput, type AgentModelSelection } from "@hx/ui/agent";
import { FolderGit2, FolderOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { BP_MID } from "../../../core/constants";
import { CREATE_SLOW_MS, CREATE_TIMEOUT_MS, modeZh, TXT_CREATE_SLOW, TXT_MODE, TXT_NO_ROUTE, TXT_UNPAIRED } from "../../../agentgui/constants";
import { useAgHub, useConn } from "../../../agentgui/hooks";
import { modePicker } from "../../../agentgui/options";
import { prefetchOpts, reloadOpts, useAgentOpts, useOptsVersion } from "../../../agentgui/opts";
import { EMPTY_VIEW } from "../../../agentgui/reduce";
import { placeNewSession } from "../../../agentgui/tree";
import { ClientIcon } from "./ClientIcon";
import type { SessionInfo } from "../../../agentgui/types";
import { DirPicker } from "./DirPicker";
import { ModelPicker } from "./ModelPicker";
import { linkIssue, STORAGE_NEW_ISSUE, STORAGE_NEW_TEXT, type IssueRef } from "../../../agentgui/issue";
import { clientsOf, DEFAULT_MODEL, isEffort, modelOpts, STORAGE_NEW_INSTANCE, STORAGE_NEW_PICK } from "./ModelPanel";
import { GuideCard, useGuide } from "./Guide";
import { LOCAL, WorkspaceMode, worktreeParam, type Workspace } from "./WorkspaceMode";
import { markSetup } from "../../../agentgui/scripts";
import { useWide } from "./layout";
import { LoginCard } from "./Login";
import { ApproveOnly, basename, GUIDE, guiLink, SETTINGS, sessionLink } from "./parts";

export const STORAGE_NEW_CWD = "aioa.ag.newCwd";
const readIssue = (): IssueRef | null => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_NEW_ISSUE) ?? "null") as IssueRef | null;
  } catch {
    return null;
  }
};
const TITLE_MAX = 40;
const RECENT_DIRS = 6;
const BROWSE = "\u0000browse";
const OLD_PROBE_RE = /未知方法/;
type Pick = { model?: string; effort?: string; mode?: string };
// 从会话里的模型选择器跳过来时带着的选择
function initialPicks(): Record<string, Pick> {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_NEW_PICK) ?? "null") as AgentModelSelection | null;
    return v?.client ? { [v.client]: { model: v.model === DEFAULT_MODEL ? "" : v.model, ...(v.effort ? { effort: v.effort } : {}) } } : {};
  } catch {
    return {};
  }
}

// 新会话页: 居中欢迎 + 吸底输入框; 框里 模型 · 强度 (按实例分组) 与权限模式, 框下项目目录 (主机在顶栏). 选项都来自 Agent 公布的配置
export function NewSession({ host }: { host: string }) {
  const c = useConn(host);
  const [cwd, setCwd] = useState(() => localStorage.getItem(STORAGE_NEW_CWD) ?? "");
  const [dirs, setDirs] = useState<string[]>([]);
  const [browse, setBrowse] = useState(false);
  const [instance, setInstance] = useState(() => localStorage.getItem(STORAGE_NEW_INSTANCE) ?? "");
  // 每个 Agent 各记一份选择: 换到别的 Agent 再换回来不丢, 选了别的 Agent 的模型也不会被它的默认值冲掉
  const [picks, setPicks] = useState<Record<string, Pick>>(initialPicks);
  // 从 Issue 页 "交给 Agent 做" 来: 预填提示词, 建好后把会话与 issue 关联
  const [text, setText] = useState(() => localStorage.getItem(STORAGE_NEW_TEXT) ?? "");
  const [fromIssue] = useState(readIssue);
  const [ws, setWs] = useState<Workspace>(LOCAL);
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const hub = useAgHub();
  const narrow = !useWide(BP_MID);
  // 别的实例的模型读到后重算 clients
  useOptsVersion();
  const g = useGuide(host);
  const ready = c.state === "ready";
  const inst = c.instances.find((i) => i.id === instance) ?? c.instances[0];
  const opts = useAgentOpts(c.c, host, inst?.id, ready);
  const mo = useMemo(() => modelOpts(EMPTY_VIEW, opts.info), [opts.info]);
  const mp = useMemo(() => modePicker(EMPTY_VIEW, opts.info), [opts.info]);

  useEffect(() => {
    localStorage.removeItem(STORAGE_NEW_CWD);
    localStorage.removeItem(STORAGE_NEW_INSTANCE);
    localStorage.removeItem(STORAGE_NEW_PICK);
    localStorage.removeItem(STORAGE_NEW_TEXT);
    localStorage.removeItem(STORAGE_NEW_ISSUE);
  }, []);
  useEffect(() => {
    if (!ready) return;
    void c.c
      .hx<{ dirs: string[] }>("dirs/recent")
      .then((r) => {
        setDirs(r.dirs ?? []);
        setCwd((v) => v || r.dirs?.[0] || "");
      })
      .catch(() => undefined);
  }, [ready, c.c]);
  // 进页面就把各 Agent 的模型都读来, 打开选择器时已经齐了; 读不到的原因挂在对应 Agent 上
  useEffect(() => {
    if (ready) prefetchOpts(c.c, host, c.instances.map((i) => i.id));
  }, [ready, c.c, host, c.instances]);

  const mine = (inst && picks[inst.id]) || {};
  const model = mine.model ?? (inst?.model || "");
  const effort = mine.effort ?? "";
  const mode = mine.mode ?? (inst?.mode || "");
  const setPick = (id: string, p: Pick) => setPicks((all) => ({ ...all, [id]: { ...all[id], ...p } }));
  const curModel = model || mo.model?.current || DEFAULT_MODEL;
  const curEffort = effort || mo.thought?.current || "";
  const curMode = mode || mp?.current || "";
  const start = async () => {
    const t = text.trim();
    if (!t || !inst || !cwd.trim() || busy) return;
    setBusy(true);
    setSlow(false);
    c.c.clearLogin();
    // 第一次用某个 Agent 时 npx 要下载适配器, 可能几分钟
    const slowTimer = setTimeout(() => setSlow(true), CREATE_SLOW_MS);
    try {
      const p: Record<string, unknown> = { instance: inst.id, cwd: cwd.trim(), title: t.split("\n")[0]!.slice(0, TITLE_MAX) };
      if (model && model !== DEFAULT_MODEL) p.model = model;
      if (mode) p.mode = mode;
      if (effort && mo.thought) p.config = { [mo.thought.id]: effort };
      const wt = worktreeParam(ws);
      if (wt) p.worktree = wt;
      const info = await c.c.hx<SessionInfo>("session/create", p, CREATE_TIMEOUT_MS);
      c.c.putSession(info);
      if (fromIssue) linkIssue(host, info.id, fromIssue);
      // worktree 会话: 会话页打开后跑项目的 setup 脚本
      if (info.worktree) markSetup(host, info.id);
      placeNewSession(host, info.id);
      void c.c.acpRequest(info.id, "session/prompt", { prompt: [{ type: "text", text: t }] }).catch((e: Error) => kitToast.error(e.message));
      location.hash = sessionLink(host, info.id);
    } catch (e) {
      // 未登录时探针另发 auth_required, 由登录卡说明, 不再弹一条
      if (!c.c.snapshot().login) kitToast.error((e as Error).message);
      setBusy(false);
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
    }
  };

  const approveOnly = c.state === "noroute" || c.state === "unreachable";
  const blocked = !host ? "先在设置里配对一台主机" : c.state === "unpaired" ? TXT_UNPAIRED : approveOnly ? c.err || TXT_NO_ROUTE : !ready ? c.err || "正在连接主机" : "";
  const login = c.login && (!c.login.instance || c.login.instance === inst?.id) && !c.login.sid ? c.login : null;
  const pending = hub.cards.filter((x) => x.host === host).length;

  const here = cwd.trim();
  const project = here ? basename(here) : "";
  const recent = [...(here && !dirs.includes(here) ? [here] : []), ...dirs.slice(0, RECENT_DIRS)].map((d) => ({ value: d, label: basename(d), description: d, icon: <FolderGit2 /> }));
  const dirOptions = [...recent, { value: BROWSE, label: "浏览其他目录…", description: "逐层选, 或直接输入路径", icon: <FolderOpen /> }];
  const clients = clientsOf(host, c.instances, inst?.id ?? "", opts.info ? mo.models : null, (i) => i.cmd);
  const selection: AgentModelSelection = { client: inst?.id ?? "", model: curModel, effort: isEffort(curEffort) ? curEffort : undefined };
  const pickModel = (v: AgentModelSelection) => {
    setPick(v.client, { model: v.model === DEFAULT_MODEL ? "" : v.model, ...(v.effort ? { effort: v.effort } : {}) });
    if (v.client !== inst?.id) setInstance(v.client);
  };
  const oldProbe = OLD_PROBE_RE.test(opts.err);

  // 权限模式与会话页同一套中文名; 还在读时也占着位置 (不让输入框的工具条跳动), 读不到时说原因
  const modeSelect =
    mp && mp.choices.length > 0 ? (
      <ComposerSelect
        label={!mp.name || /^mode$/i.test(mp.name) ? TXT_MODE : mp.name}
        options={mp.choices.map((x) => ({ value: x.value, label: modeZh(x.value, x.name)?.name ?? x.name, description: modeZh(x.value, x.name)?.description ?? x.description, icon: <ShieldCheck /> }))}
        value={curMode}
        onValueChange={(v) => inst && setPick(inst.id, { mode: v })}
      />
    ) : (
      c.instances.length > 0 && (
        <Button size="xs" variant="ghost" disabled className="text-muted-foreground" title={opts.err || undefined}>
          <ShieldCheck />
          {opts.loading || !opts.err ? "读取权限模式…" : "读不到权限模式"}
        </Button>
      )
    );
  const modelMenu =
    c.instances.length > 0 &&
    (opts.loading && !opts.info ? (
      <Button size="xs" variant="ghost" disabled className="text-muted-foreground">
        读取 Agent 的模型
      </Button>
    ) : (
      <ModelPicker host={host} clients={clients} value={selection} onValueChange={pickModel} sheet={narrow} onOpen={() => prefetchOpts(c.c, host, c.instances.map((i) => i.id))} onRetry={(i) => void reloadOpts(c.c, host, i)} />
    ));
  const optsNote = oldProbe ? (
    <span className="px-1.5 text-xs text-muted-foreground" title={opts.err}>
      探针版本旧, 重装后可选模型与权限
    </span>
  ) : opts.err ? (
    <Button size="xs" variant="ghost" className="text-muted-foreground" title={opts.err} onClick={opts.refresh}>
      <RefreshCw />
      读不到模型, 重试
    </Button>
  ) : opts.info ? (
    <Button size="icon-xs" variant="ghost" className="text-muted-foreground" title="重新读取 Agent 的模型与权限" aria-label="重新读取 Agent 的模型与权限" disabled={opts.loading} onClick={opts.refresh}>
      <RefreshCw className={opts.loading ? "animate-spin" : undefined} />
    </Button>
  ) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-3 sm:px-4">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="mb-1 grid size-10 place-items-center rounded-xl border bg-card text-muted-foreground shadow-xs">
            <ClientIcon of={inst} className="size-5" />
          </span>
          <h2 className="text-balance text-2xl font-semibold tracking-tight text-foreground">{project ? `要在 ${project} 里做点什么?` : "今天让 Agent 做点什么?"}</h2>
          {g.step && g.step !== "route" && g.step !== "login" ? (
            <GuideCard g={g} />
          ) : approveOnly ? (
            <ApproveOnly text={blocked} n={pending} onRetry={c.state === "unreachable" ? () => c.c.kick() : undefined} />
          ) : (
            <p className="text-sm text-muted-foreground">{blocked || "选好项目与 Agent, 发出第一条消息就开始"}</p>
          )}
          {blocked && !approveOnly && !g.step && (
            <Button variant="outline" size="sm" asChild>
              <a href={guiLink(SETTINGS)}>去设置</a>
            </Button>
          )}
          {approveOnly && (
            <a href={guiLink(GUIDE)} className="text-xs text-muted-foreground underline hover:text-foreground">
              为什么只能审批?
            </a>
          )}
        </div>
        <div className="flex flex-col">
          {login && <LoginCard conn={c.c} login={login} instance={inst} onDone={() => void start()} />}
          {busy && slow && (
            <p role="status" className="mb-1 text-center text-xs text-muted-foreground">
              {TXT_CREATE_SLOW}
            </p>
          )}
          <PromptInput
            value={text}
            onValueChange={setText}
            onSubmit={() => void start()}
            busy={busy}
            disabled={!ready}
            attachments={false}
            autoFocus
            placeholder={ready ? (here ? "描述要做的事, 回车开始" : "先在下面选项目目录") : blocked || "正在连接主机"}
            busyPlaceholder="正在启动 Agent"
            toolbar={modeSelect}
            status={modelMenu}
          />
          <div data-slot="composer-footer" className="flex min-w-0 flex-wrap items-center gap-1 px-1 pt-1">
            {recent.length > 0 ? (
              <ComposerSelect label="项目目录" options={dirOptions} value={here} onValueChange={(v) => (v === BROWSE ? setBrowse(true) : setCwd(v))} side="top" disabled={!ready} />
            ) : (
              <Button size="xs" variant="ghost" className="text-muted-foreground" disabled={!ready} onClick={() => setBrowse(true)}>
                <FolderOpen />
                选项目目录
              </Button>
            )}
            <WorkspaceMode conn={c.c} cwd={here} ready={ready} supported={!!c.caps?.worktree} value={ws} onChange={setWs} />
            <span className="ml-auto flex items-center">{optsNote}</span>
          </div>
        </div>
      </div>
      {ready && <DirPicker conn={c.c} open={browse} onOpenChange={setBrowse} start={here} onPick={setCwd} />}
    </div>
  );
}
