// Agent GUI 运行时常量与文案

export const STORAGE_AG_PAIRS = "aioa.ag.pairs";
export const STORAGE_AG_HOST = "aioa.ag.host";
export const STORAGE_AG_MODE = "aioa.ag.mode";
export const STORAGE_AG_RIGHT = "aioa.ag.right";
export const STORAGE_AG_MOCK = "aioa.ag.mock";
export const STORAGE_AG_PREFS = "aioa.ag.prefs";
export const STORAGE_AG_DRAFTS = "aioa.ag.drafts";
export const STORAGE_AG_NOTIFY = "aioa.ag.notify";
export const STORAGE_AG_TREE = "aioa.ag.tree";
// 在某个文件夹里新建会话: 建好后放进去 ([主机, 文件夹])
export const STORAGE_AG_NEW_FOLDER = "aioa.ag.newFolder";
// 左栏文件夹树: 连续改动合并后再存服务端; 手机长按出菜单; 拖到收起的文件夹上停一会儿自动展开
export const TREE_SAVE_MS = 400;
export const LONG_PRESS_MS = 500;
export const DRAG_EXPAND_MS = 600;
export const TXT_NO_TITLE = "未命名";
export const TXT_NEW_FOLDER = "新文件夹";
// 每个会话最多暂存几条草稿; 本地诊断环形缓冲条数
export const DRAFT_MAX = 20;
export const DIAG_MAX = 500;
export const MENTION_MAX = 50;
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const KEY_DB = "aioa-agentgui";
export const KEY_STORE = "keys";
export const KEY_DEVICE = "device";

export const HELLO_TIMEOUT_MS = 3_000;
export const HANDSHAKE_TIMEOUT_MS = 6_000;
export const HX_TIMEOUT_MS = 15_000;
export const LIVENESS_TIMEOUT_MS = 3_000;
export const RETRY_MIN_MS = 1_000;
export const RETRY_MAX_MS = 30_000;
// 本机 / 局域网直连且页面在前台: 一直按 1s, 2s, 4s 重试, 最长隔 5 秒, 不降成慢速
export const DIRECT_RETRY_MAX_MS = 5_000;
// 断线这么久还没连回: conn.lost = true, 界面别再把会话当在跑 (停掉 "工作中" 计时)
export const CONN_LOST_MS = 10_000;
export const PAGE_TURNS = 20;
export const DIFF_PREVIEW_LINES = 40;
export const HOLD_MS = 1_000;
export const SLOW_RETRY_MS = 60_000;
// 打开页面时先拉的 inbox, 这么久内长连第一次连上就不再拉
export const INBOX_FRESH_MS = 10_000;
// 所有路线连续这么多轮都不通: 不再快速退避, 改为 "只能审批" 并慢速重试
export const ROUTE_FAIL_ROUNDS = 3;
// 建会话超过这么久还没回: 提示首次下载适配器
export const CREATE_SLOW_MS = 5_000;
export const CREATE_TIMEOUT_MS = 5 * 60_000;
export const ID_HEX = 16;

export const ROUTE_LABEL: Record<string, string> = { local: "本机", lan: "局域网", tunnel: "内网穿透", relay: "中继" };
// 连接状态面板: 四种连法的全名与一句说明 (三条直连按 ROUTE_ORDER 试, 都不通时经 Hub 中继)
export const ROUTE_KIND_NAME: Record<string, string> = { local: "本机直连 (localhost)", lan: "局域网直连", tunnel: "内网穿透直连" };
export const ROUTE_KIND_HINT: Record<string, string> = {
  local: "在跑探针的那台电脑上打开本页时用",
  lan: "同一局域网的设备, https 页面要配 https 地址",
  tunnel: "在探针设置里填隧道地址后, 任何网络都能直连",
};
export const TXT_RELAY_NAME = "经 Hub 中继";
export const TXT_RELAY_HINT = "直连都不通时走 Hub: 只能看会话列表和审批, 不能发消息";
export const ROUTE_ORDER = ["local", "lan", "tunnel"] as const;

export const TXT_NO_ROUTE = "这台设备没有能用的直连: 在主机本机或同一局域网打开, 或给探针配内网穿透地址";
export const TXT_APPROVE_ONLY = "直连不通, 现在经 Hub 中继, 只能审批; 点顶栏的连接状态看原因";
export const TXT_ROUTE_LOCAL_OFF = "不是这台主机本机, 本机地址用不了";
export const TXT_ROUTE_MIXED = "https 页面不能连 ws:// 局域网地址";
export const TXT_CREATE_SLOW = "首次启动正在下载适配器, 最长可能几分钟";
export const TXT_SCOPE_DENIED = "此主机开了 Agent 但密钥缺 probe:agent 权限";
export const TXT_RECONNECT = "重连中, 显示的可能不是最新";
export const TXT_UNPAIRED = "这台主机还没配对";
export const TXT_AUTH_FAIL = "主机不认这台设备, 请重新配对";
export const TXT_HOST_CHANGED = "主机身份与配对时不一致, 已停止连接";
export const TXT_NOT_READY = "未连上主机";
export const TXT_SEND_FAIL = "没有发出去";
export const TXT_ALLOW_ONCE = "允许一次";
export const TXT_ALLOW_ALWAYS = "总是允许";
export const TXT_REJECT = "拒绝";
export const TXT_REJECT_SAY = "拒绝并说明";
export const TXT_SEE_ALL = "看全部";
export const TXT_NEW_SESSION = "新会话";

export const STATE_LABEL: Record<string, string> = { starting: "启动中", running: "运行中", waiting: "等你", idle: "完成", error: "出错", closed: "已关闭" };
export const STATE_DOT: Record<string, "info" | "warning" | "success" | "destructive" | "muted"> = {
  starting: "info",
  running: "info",
  waiting: "warning",
  idle: "success",
  error: "destructive",
  closed: "muted",
};
export const RISK_LABEL: Record<string, string> = { low: "低风险", mid: "中风险", high: "高风险" };
export const KIND_LABEL: Record<string, string> = {
  read: "读取",
  edit: "编辑",
  delete: "删除",
  move: "移动",
  search: "搜索",
  execute: "运行",
  think: "思考",
  fetch: "联网",
  switch_mode: "切换模式",
  other: "工具",
};
// ACP PermissionOption.kind
export const OPT_ALLOW_ONCE = "allow_once";
export const OPT_ALLOW_ALWAYS = "allow_always";
export const OPT_REJECT_ONCE = "reject_once";
// ACP 配置选项分类
export const CAT_MODEL = "model";
export const CAT_MODE = "mode";
export const CAT_THOUGHT = "thought_level";
// 窗口宽于这个值右栏才并排停靠 (外壳侧栏 + 会话列表 + 右栏之后对话区还要留够宽), 窄一些时盖在对话上
export const BP_RIGHT_DOCK = 1600;
// t3code 有而探针还没有的能力: 界面先禁用, 写明要补的接口
export const TXT_NEED_GIT_WRITE = "这台主机的探针版本旧, 没有提交 / 推送 / 建 PR; 在主机上重新运行安装命令更新探针后可用。";
export const TXT_NEED_PTY = "这台主机的探针版本旧, 没有终端; 在主机上重新运行安装命令更新探针后可用。";
export const TXT_TERM_OFF = "主机没开终端: 在主机上用 AIOA_SHELL=1 启动探针 (与资源页终端同一个开关)。";
// push / pull / 建 PR 要联网, 比普通 hx 请求等得久
export const GIT_NET_TIMEOUT_MS = 130_000;
export const STORAGE_AG_TERM_H = "aioa.ag.termH";
// 工作台终端标签的 sid 与恢复凭证, 后接 .主机.Agent 会话 (sessionStorage)
export const STORAGE_AG_TERMS = "aioa.ag.terms";
export const TXT_TERM_NO_ATTACH = "探针版本旧, 不支持断线接回; 在主机上重新运行安装命令更新探针后可用";
// 仓库没有任何远端时推送 / 拉取 / 建 PR 的原因
export const TXT_NO_REMOTE = "没有远端";
// 模型选择器的收藏与最近使用 (按主机分)
export const STORAGE_AG_MODEL_PICKS = "aioa.ag.modelPicks";
// 运行中排队的消息 (按 主机/会话) 与插话请求的超时
export const STORAGE_AG_QUEUE = "aioa.ag.queue";
export const STEER_TIMEOUT_MS = 15_000;
export const TERM_H = { base: 260, min: 140, max: 720 };
// 权限模式的中文名与说明: 先按 "id:英文名" 找 (同一个 id 在不同 Agent 意思不同, 如 default 在 Claude Code 是 Manual, 在 OMP 是 Default), 再按 id; 认不出的照原样
export const MODE_ZH: Record<string, { name: string; description: string }> = {
  // Claude Code
  "default:Manual": { name: "手动", description: "改动前都先问我" },
  acceptEdits: { name: "自动接受改动", description: "文件改动直接通过, 其余照常询问" },
  plan: { name: "计划", description: "先出计划, 确认后再动手改代码" },
  auto: { name: "自动", description: "由 Agent 判断哪些操作需要我批准" },
  bypassPermissions: { name: "跳过权限", description: "所有操作直接放行, 不再询问" },
  dontAsk: { name: "不询问", description: "没有预先允许的操作直接拒绝" },
  // OMP
  "default:Default": { name: "默认", description: "标准模式" },
  // Codex
  "read-only": { name: "只读", description: "改文件, 跑命令, 联网都要我批准" },
  "workspace-write": { name: "工作区可写", description: "可改工作区里的文件, 写到外面或联网前询问" },
  agent: { name: "自动审查", description: "只在发现可能不安全的操作时询问" },
  "agent-full-access": { name: "完全访问", description: "文件与网络不受限制, 不再询问" },
  // DSH
  "danger-full-access": { name: "完全访问", description: "不进沙箱, 不再询问" },
};
export const modeZh = (value: string, name?: string) => MODE_ZH[`${value}:${name ?? ""}`] ?? MODE_ZH[value];
export const TXT_MODE = "模式";
// ACP 扩展: 运行中不打断地插话
export const STEER_METHOD = "_session/steering";
// 会话中途换 Agent: 探针记进日志的标记 (与 tools/probe-agent-const.mjs 的 HANDOFF 同值), 交接块的 _meta 键
export const HANDOFF = { start: "_hx/handoff_start", done: "_hx/handoff", failed: "_hx/handoff_failed", meta: "hxHandoff" } as const;
export const isHandoffBlock = (b: unknown): boolean => Boolean((b as { _meta?: Record<string, unknown> } | null)?._meta?.[HANDOFF.meta]);
