// 由 tools/gen-agents-compose.ts 从 protocol/src/v1/agents-mirror.ts 与 agent-swap.ts 打包 (pnpm run gen:agents), 不要手改; 与主 DO 合成人员池与桥接监控, 服务端自动换人是同一份代码 (#1803, #1853, #2014)
// protocol/src/v1/constants.ts
var API_V1 = "/api/v1";

// protocol/src/v1/ctx.ts
var CTX_PERMS_ANY_MODE = ["provision", "skills"];
var CTX_AGENT_MODE_LABEL = { readonly: "只读", bridge: "桥接", readwrite: "读写" };
var PATH_CTX = `${API_V1}/ctx`;
var PATH_CTX_ME = `${PATH_CTX}/me`;
var PATH_CTX_ROOMS = `${PATH_CTX}/rooms`;
var PATH_CTX_MESSAGES = `${PATH_CTX}/messages`;
var PATH_CTX_THREAD = `${PATH_CTX}/thread/{seq}`;
var PATH_CTX_TURN = `${PATH_CTX}/turn/{seq}`;
var PATH_CTX_BUNDLE = `${PATH_CTX}/bundle/{seq}`;
var PATH_CTX_SEARCH = `${PATH_CTX}/search`;
var PATH_CTX_LISTEN = `${PATH_CTX}/listen`;
var PATH_CTX_SEND = `${PATH_CTX}/send`;
var PATH_CTX_FILE = `${PATH_CTX}/file/{id}`;
var PATH_CTX_WORKING = `${PATH_CTX}/working`;
var PATH_CTX_AGENTS = `${PATH_CTX}/agents`;
var PATH_CTX_AGENTS_STALE = `${PATH_CTX}/agents/stale`;
var PATH_CTX_DISPATCH = `${PATH_CTX}/dispatch`;
var PATH_CTX_DISPATCH_BRIDGE = `${PATH_CTX}/dispatch-bridge`;
var PATH_CTX_GRANT_RELEASE_BY_CTX = `${PATH_CTX}/grants/{id}/release`;
var PATH_CTX_DISPATCH_REPLY = `${PATH_CTX}/dispatch/{messageId}`;
var PATH_CTX_AGENT = `${PATH_CTX}/agents/{gateway}/{agentId}`;
var CTX_DISPATCH_NO_PLATFORM = "其他平台";
var CTX_QUOTA_OUT_LEAF = "额度用完";
var CTX_QUOTA_OUT_HOLD_MS = 36e5;
var PATH_CTX_GRANTS = `${API_V1}/ctx-grants`;
var PATH_CTX_GRANT = `${API_V1}/ctx-grants/{id}`;
var PATH_CTX_GRANT_RESET = `${PATH_CTX_GRANT}/reset`;
var PATH_CTX_FILTERS = `${API_V1}/ctx-filters`;
var PATH_CTX_FILTER = `${API_V1}/ctx-filters/{id}`;
var PATH_CHAT_CTX = `${API_V1}/chats/{channel}/ctx`;
var PATH_CHAT_MENTION_STATUS = `${API_V1}/chats/{channel}/mentions/{seq}`;
var PATH_CHAT_TURN_RECORD = `${API_V1}/chats/{channel}/turns/{seq}/record`;
var CTX_BRIDGE_TIMEOUT_MS = 31 * 6e4;
var CTX_WORK_SHOW_MS = 2 * 6e4;
var CTX_BRIDGE_QUIET_MS = 30 * 6e4;
var CTX_BRIDGE_PUSH_QUIET_MS = 6 * 60 * 6e4;
var CTX_BRIDGE_IDLE_MS = 2 * 6e4;
var BRIDGE_FAIL = { sendFail: ["网关没送到", "请接入它的人看下网关后再 @"], replyFail: ["它回复出错", "可以稍后再 @ 一次"] };
var MENTION_REASON = {
  gone: "它已结束或过期, 重新接入后再 @",
  pending: "它还没接入成功, 接入后再 @",
  owner: "它不收群里的 @, 只接接入它的人在对话里说的需求",
  readonly: "它只读群消息, 不收 @",
  denied: "它只收接入它的人的 @, 请对方放开谁能 @ 它",
  missed: "它读不到本群或被过滤, 请接入它的人放开后再 @",
  topic: "它只在接入它的那个议题里干活, 去议题里 @ 它",
  depth: "机器人之间接力 @ 太深, 不再触发; 请人 @ 它, 或带 --cause 指向触发你的那条再 @",
  waiting: "它现在没在听, 上线后会收到",
  forwarding: "正在经网关转给它",
  forwarded: "已经网关以接入它的人的身份转给它, 回复会发回本群",
  replied: "它的回复已发回本群",
  sendFail: `${BRIDGE_FAIL.sendFail[0]}, ${BRIDGE_FAIL.sendFail[1]}`,
  replyFail: `${BRIDGE_FAIL.replyFail[0]}, ${BRIDGE_FAIL.replyFail[1]}`,
  timeout: `${CTX_BRIDGE_TIMEOUT_MS / 6e4} 分钟没等到网关回调, 网关可能离线, 可以再 @ 一次`,
  still: "它还在跑, 只是久没回调, 回复到了会发回本群",
  queued: "它正在别的群干活, 排着队, 轮到时自动转给它",
  relaying: "正在转进它建定时任务的对话",
  patrol: "它下一轮巡群时处理"
};
var turnEnd = (r) => (r.state === "forwarded" ? Math.max(r.at, r.done) : r.done) + (r.state === "forwarded" || r.state === "watching" ? CTX_BRIDGE_TIMEOUT_MS : 0);
var ctxBridgeTurnOpen = (r, now) => (r.state === "forwarded" || r.state === "watching") && now < turnEnd(r);
var AGENT_READ_ONLY = CTX_AGENT_MODE_LABEL.readonly;
var CTX_PRODUCTS = ["claude", "codex", "gemini", "antigravity", "copilot", "grok", "opencode", "pi", "openclaw", "qwen", "kimi", "dsh", "mistral", "omp", "kiro", "amp", "droid", "warp", "junie", "muse", "devin", "goose", "crush", "aider", "cline", "kilo", "hermes", "auggie", "openhands", "iflow", "codebuddy", "qoder", "trae", "other"];
var CTX_GENERIC_PROMPT = "ctx-grant";
var CTX_OWN_PROMPT = { claude: "ctx-connect-claude", codex: "ctx-connect-codex", dsh: "ctx-connect-dsh", omp: "ctx-connect-omp" };
var CTX_PRODUCT_PROMPT = Object.fromEntries(CTX_PRODUCTS.map((p) => [p, CTX_OWN_PROMPT[p] ?? CTX_GENERIC_PROMPT]));

// protocol/src/v1/agent-pool.ts
var POOL_BLOCKED = ["working", "pending", "timeout", "error"];
var POOL_BUSY = ["working", "pending"];
var POOL_WORKING = ["working"];
var bridgeBlocked = (b) => !!b && POOL_BLOCKED.includes(b.state);
var bridgeWorking = (b) => !!b && POOL_WORKING.includes(b.state) && !b.wsBlock;
var bridgeBusy = (b) => !!b && POOL_BUSY.includes(b.state);
var CTX_BRIDGE_START_MS = 5 * 6e4;
var BRIDGE_REASON = {
  unstarted: `@ 后 ${CTX_BRIDGE_START_MS / 6e4} 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关`,
  stalled: `开工后 ${CTX_BRIDGE_TIMEOUT_MS / 6e4} 分钟没动静也没回调, 换一位或再 @ 一次`,
  // 截止时这条没开始, 但网关说它还忙着前一件 (#25885): 排在后面, 照工作中续等, 不判没开工 / 没动静
  queued: "网关在忙前一件, 这条排在后面"
};

// protocol/src/v1/agent-pick.ts
var PICK_TIER = { attached: 0, fresh: 1 };
var PICK_USED_MAX = 85;
var PICK_LEFT_MIN = 100 - PICK_USED_MAX;
var PICK_ROOM_MIN = 1e6;
function quotaRoom(a) {
  const rooms = (a.quotaMeters ?? []).filter((m) => m.unit === "token" && m.limit > 0).map((m) => Math.max(0, m.limit - m.used));
  return rooms.length ? Math.min(...rooms) : void 0;
}
var quotaAmple = (a) => (quotaRoom(a) ?? 0) >= PICK_ROOM_MIN;
var quotaOutOf = (a) => a.quotaOut === true || a.quotaLeft === 0;
function quotaBlock(a) {
  if (quotaOutOf(a)) return "额度用完";
  if (typeof a.quotaLeft !== "number") return "额度读不出";
  if (a.quotaLeft < PICK_LEFT_MIN) return `已用 ${100 - a.quotaLeft}%, 超过 ${PICK_USED_MAX}%`;
  const room = quotaRoom(a);
  if (room === void 0) return "额度总量读不出";
  if (room < PICK_ROOM_MIN) return "额度总量太小";
  return void 0;
}
function pickBlock(a) {
  if (a.busy) return "忙";
  if (a.localOnly) return "仅本地使用";
  if (a.bridge?.wsBlock) return a.bridge.wsBlock;
  if (a.refused) return "拒接过";
  if (bridgeBlocked(a.bridge)) return "桥接在跑或卡住";
  return quotaBlock(a);
}
var pickable = (a) => pickBlock(a) === void 0;
function pickTier(a) {
  if (!pickable(a)) return void 0;
  return a.attached ? PICK_TIER.attached : PICK_TIER.fresh;
}
function rankDispatch(list) {
  const rows2 = list.flatMap((a, i) => {
    const tier = pickTier(a);
    return tier === void 0 ? [] : [{ a, i, tier, room: quotaRoom(a) ?? -1, left: a.quotaLeft }];
  });
  return rows2.sort((x, y) => x.tier - y.tier || y.room - x.room || y.left - x.left || x.i - y.i).map((r) => r.a);
}
function dispatchStats(list) {
  const s = { total: list.length, attached: 0, idle: 0, idleWithQuota: 0, quotaOut: 0, quotaLow: 0, quotaUnknown: 0, quotaSmall: 0, busy: 0, working: 0, pending: 0, reusable: 0, busySettled: 0, busyElsewhere: 0 };
  for (const a of list) {
    if (a.attached) s.attached++;
    if (quotaOutOf(a)) s.quotaOut++;
    else if (typeof a.quotaLeft !== "number") s.quotaUnknown++;
    else if (a.quotaLeft < PICK_LEFT_MIN) s.quotaLow++;
    else if (!quotaAmple(a)) s.quotaSmall++;
    if (bridgeWorking(a.bridge)) s.working++;
    else if (a.bridge?.state === "pending") s.pending++;
    if (a.bridge?.state === "idle" && pickTier(a) !== void 0) s.reusable++;
    if (a.busy) {
      s.busy++;
      if (!a.bridge) s.busyElsewhere++;
      else if (!bridgeBusy(a.bridge)) s.busySettled++;
    } else {
      s.idle++;
      if (!quotaBlock(a)) s.idleWithQuota++;
    }
  }
  return s;
}
var dispatchPickCore = (agents) => ({ pick: rankDispatch(agents), stats: dispatchStats(agents) });

// protocol/src/v1/agent-adapter.ts
var IP_403 = /\b403\b/;
var VIA = { true: "manual", false: "gateway" };
var BaseAgentAdapter = class {
  product;
  manual = false;
  cardOrigin;
  manualSession(_target) {
    return false;
  }
  sessionVia(target) {
    return VIA[String(this.manualSession(target))];
  }
  grantScope(x) {
    return { perms: [...x.perms], ...x.mention ? { mention: x.mention } : {} };
  }
  guide(text) {
    return text();
  }
  connectDrop() {
    return [];
  }
  connectNote(x) {
    return x.at;
  }
  bareMessageId(id) {
    return id;
  }
  ipRefused(text) {
    return IP_403.test(text);
  }
  cardFacts() {
    return [];
  }
};

// protocol/src/v1/agent-kinds.ts
var AGENT_FAMILY_LABEL = { local: "本地 Agent", cloud: "云 Agent" };
var AGENT_KINDS = {
  local: { family: "local", label: AGENT_FAMILY_LABEL.local, line: "被 @ 时干活, 用你电脑上的命令行", credential: "token", perms: ["read", "listen", "send", "dispatch", "register", "provision", "skills"] },
  "cloud-user": { family: "cloud", mode: "user", label: AGENT_FAMILY_LABEL.cloud, line: "被 @ 才干活, 范围内的群都能用", credential: "token", perms: ["read", "listen", "send", "dispatch", "register", "provision", "skills"] },
  "cloud-poll": { family: "cloud", mode: "poll", label: AGENT_FAMILY_LABEL.cloud, line: "长期定时看群, 自己接活处理", credential: "key", perms: ["read", "send"] }
};
var CTX_TOGGLE_SUB = `关掉后${AGENT_FAMILY_LABEL.local} 与用户触发的${AGENT_FAMILY_LABEL.cloud} 都看不到也发不了这个群; 定时巡群不受影响`;

// protocol/src/v1/plugin-view-fetch.ts
var PATH_PLUGIN_VIEW_FETCHED = `${API_V1}/plugin-view/{id}/{view}/fetched`;

// protocol/src/v1/plugin-view.ts
var PATH_PLUGIN_VIEW_ROOT = `${API_V1}/plugin-view`;
var PATH_PLUGIN_VIEW = `${PATH_PLUGIN_VIEW_ROOT}/{id}/{view}`;

// protocol/src/v1/chat-ext.ts
var PATH_EVENTS_BY_SEQS = `${API_V1}/events/seq`;
var PATH_DMS = `${API_V1}/dms`;
var AGENT_ACTIVE_FLUSH_MS = 30 * 6e4;
var MAX_CARD_BYTES = 64 * 1024;
var MINUTE = 6e4;
var HOUR = 60 * MINUTE;

// protocol/src/v1/projects.ts
var DOMAIN_TARGET_PREFIX = "d:";
var domainTarget = (domain) => `${DOMAIN_TARGET_PREFIX}${domain}`;

// protocol/src/v1/mapping.ts
var MAPPING_TOKEN_EXPIRES = Number.MAX_SAFE_INTEGER;
var MANUAL_PERMS = ["read", "send"];
var manualDispatchLine = (productName) => `在 ${productName} 对话里发需求, 它在那里回复`;
var PATH_MAPPING = `${API_V1}/mappings/{scope}`;
var PATH_CHAT_WORKSPACE = `${API_V1}/chats/{channel}/workspace`;
var PATH_CHAT_WORKSPACE_AGENT = `${PATH_CHAT_WORKSPACE}/agents/{tok}`;
var PATH_CHAT_WORKSPACE_AGENT_RESET = `${PATH_CHAT_WORKSPACE_AGENT}/reset`;
var PATH_CHAT_WORKSPACE_AGENT_SESSION = `${PATH_CHAT_WORKSPACE_AGENT}/session`;
var DOMAIN_PREFIX = domainTarget("");

// protocol/src/v1/agent-adapter-hark.ts
var PROGRESS_HARK_LABEL = "Hark";
var PROGRESS_HARK_ONLY = "在 Hark 对话里发需求, 它在那里回复";
var ID_PREFIX = /^hark_/;
var IP_REFUSED = /hark_forbidden|Hark API error 403|Hark 拒绝了请求/i;
var READ_ONLY = ["read"];
var DROP = ["perms", "mention"];
var HarkAgentAdapter = class extends BaseAgentAdapter {
  product = "hark";
  manual = true;
  cardOrigin = "hark";
  manualSession(target) {
    return !target;
  }
  /** 手动贴的只留读与归档用的发, 只有我能 @; 接了网关账号的是桥接 (#672), 只留读, 群里谁都能 @。 */
  grantScope(x) {
    const own = !x.target;
    const keep = own ? MANUAL_PERMS : READ_ONLY;
    return { perms: x.perms.filter((p) => keep.includes(p) || CTX_PERMS_ANY_MODE.includes(p)), mention: { mode: own ? "self" : "all" } };
  }
  guide() {
    return "";
  }
  connectDrop() {
    return DROP;
  }
  connectNote(x) {
    return x.picked ? x.targetNote : manualDispatchLine(x.name);
  }
  bareMessageId(id) {
    return id.replace(ID_PREFIX, "");
  }
  ipRefused(text) {
    return IP_REFUSED.test(text) || super.ipRefused(text);
  }
  cardFacts() {
    return [{ label: PROGRESS_HARK_LABEL, value: PROGRESS_HARK_ONLY }];
  }
};

// protocol/src/v1/agent-adapters.ts
var BASE_AGENT_ADAPTER = new BaseAgentAdapter();
var AGENT_ADAPTERS = [new HarkAgentAdapter()];
var byProduct = new Map(AGENT_ADAPTERS.flatMap((a) => a.product ? [[a.product, a]] : []));

// protocol/src/v1/plugin-cloud-agent-media.ts
var PATH_CLOUD_AGENT_MEDIA = `${API_V1}/cloud-agent/gateways/{id}/media`;
var CLOUD_AGENT_MEDIA_MAX_BYTES = 20 * 1024 * 1024;
var CLOUD_AGENT_SEND_MEDIA_MAX_BYTES = 10 * 1024 * 1024;

// protocol/src/v1/plugin-cloud-agent.ts
var NAME_MAX = 40;
var LABEL_MAX = 80;
var PATH_CLOUD_AGENT = `${API_V1}/cloud-agent`;
var PATH_CLOUD_AGENT_GATEWAYS = `${PATH_CLOUD_AGENT}/gateways`;
var PATH_CLOUD_AGENT_GATEWAY = `${PATH_CLOUD_AGENT_GATEWAYS}/{id}`;
var PATH_CLOUD_AGENT_HEALTH = `${PATH_CLOUD_AGENT_GATEWAY}/health`;
var PATH_CLOUD_AGENT_WORKSPACE = `${PATH_CLOUD_AGENT_GATEWAY}/workspace`;
var PATH_CLOUD_AGENT_QUOTA = `${PATH_CLOUD_AGENT_GATEWAY}/quota`;
var PATH_CLOUD_AGENT_AGENTS = `${PATH_CLOUD_AGENT_GATEWAY}/agents`;
var PATH_CLOUD_AGENT_AGENT = `${PATH_CLOUD_AGENT_AGENTS}/{agentId}`;
var PATH_CLOUD_AGENT_MESSAGES = `${PATH_CLOUD_AGENT_AGENT}/messages`;
var PATH_CLOUD_AGENT_REPLY = `${PATH_CLOUD_AGENT_AGENT}/reply`;
var PATH_CLOUD_AGENT_NOTIFY = `${PATH_CLOUD_AGENT_GATEWAY}/notify`;
var PATH_CLOUD_AGENT_HOOK = `${PATH_CLOUD_AGENT}/hook/{id}`;
var CLOUD_AGENT_HOOK_EVENT = "message.completed";
var CLOUD_AGENT_RUN_STARTED = "run.started";
var CLOUD_AGENT_RUN_FAILED = "run.failed";
var CLOUD_AGENT_RUN_EVENTS = [CLOUD_AGENT_RUN_STARTED, CLOUD_AGENT_RUN_FAILED];
var CLOUD_AGENT_HOOK_EVENTS = [CLOUD_AGENT_HOOK_EVENT, ...CLOUD_AGENT_RUN_EVENTS];
var CLOUD_AGENT_ACTIVITY_STALE_MS = 2 * 36e5;
var PATH_CLOUD_AGENT_WATCHES = `${API_V1}/cloud-agent/watches`;
var PATH_CLOUD_AGENT_WATCH = `${PATH_CLOUD_AGENT_WATCHES}/{watchId}`;
var PATH_CLOUD_AGENT_DIRECT = `${PATH_CLOUD_AGENT_GATEWAY}/direct`;
var PATH_CLOUD_AGENT_GROUPS = `${PATH_CLOUD_AGENT_GATEWAY}/groups`;
var PATH_CLOUD_AGENT_GROUP = `${PATH_CLOUD_AGENT_GROUPS}/{groupId}`;
var PATH_CLOUD_AGENT_PROJECTS = `${PATH_CLOUD_AGENT_GATEWAY}/accounts/{accountId}/projects`;
var PATH_CLOUD_AGENT_PROJECT_MESSAGES = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}/messages`;
var PATH_CLOUD_AGENT_STOP = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}/stop`;
var CLOUD_AGENT_ROOT_GROUPS = [
  { id: "g_root_aioa", name: "AIOA使用中" },
  { id: "g_root_local", name: "本地使用中" },
  { id: "g_root_idle", name: "未使用" }
];
var CLOUD_AGENT_LOCAL_LOCK_LEAF = "本地锁定";
var CLOUD_AGENT_WATCH_MAX_MS = 30 * 6e4;
var BAD_NAME = `name 为 1 到 ${NAME_MAX} 字`;
var BAD_LABEL = `name 为 1 到 ${LABEL_MAX} 字`;

// protocol/src/v1/plugin-cloud-agent-account.ts
var PATH_CLOUD_AGENT_ACCOUNTS = `${PATH_CLOUD_AGENT_GATEWAY}/accounts`;
var PATH_CLOUD_AGENT_ACCOUNT = `${PATH_CLOUD_AGENT_ACCOUNTS}/{accountId}`;
var PATH_CLOUD_AGENT_ACCOUNT_QUOTA = `${PATH_CLOUD_AGENT_ACCOUNT}/quota`;
var PATH_CLOUD_AGENT_ACCOUNT_QUOTAS = `${PATH_CLOUD_AGENT_GATEWAY}/account-quotas`;
var PATH_CLOUD_AGENT_ACCOUNT_PROXY = `${PATH_CLOUD_AGENT_ACCOUNT}/proxy`;
var PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE = `${PATH_CLOUD_AGENT_ACCOUNT_PROXY}/rotate`;
var PATH_CLOUD_AGENT_ACCOUNT_PROJECT = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}`;
var PATH_CLOUD_AGENT_ACCOUNT_WATCH = `${PATH_CLOUD_AGENT_ACCOUNT}/watch`;
var PATH_CLOUD_AGENT_RUNS = `${PATH_CLOUD_AGENT_GATEWAY}/runs`;
var CLOUD_AGENT_RUN_TIMEOUT_MS = 30 * 6e4;
var CLOUD_AGENT_RUN_WINDOW_MS = 24 * 60 * 6e4;
var QUOTA_FULL = 100;
var isRec = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var finite = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
var CLOUD_QUOTA_LABEL = "额度";
var QUOTA_UNITS = ["token", "count", "percent"];
var CLOUD_QUOTA_BAD_ERROR = "额度查询失败";
function quotaErrorOf(v) {
  if (v === void 0 || v === null || v === false || v === "") return void 0;
  if (typeof v === "string") return v.trim() || CLOUD_QUOTA_BAD_ERROR;
  if (isRec(v) && typeof v.message === "string" && v.message.trim()) return v.message.trim();
  return CLOUD_QUOTA_BAD_ERROR;
}
function quotaMeterOf(v, i) {
  if (!isRec(v)) return void 0;
  const used = finite(v.used);
  const percent = finite(v.percent);
  if (used === void 0 && percent === void 0) return void 0;
  const label = typeof v.label === "string" && v.label.trim() ? v.label : CLOUD_QUOTA_LABEL;
  const unit = QUOTA_UNITS.includes(v.unit) ? v.unit : "count";
  const resetAt2 = finite(v.resetAt);
  return { id: typeof v.id === "string" && v.id ? v.id : `m${i}`, label, used: used ?? percent ?? 0, limit: finite(v.limit) ?? 0, unit, ...percent !== void 0 ? { percent } : {}, ...resetAt2 !== void 0 ? { resetAt: resetAt2 } : {} };
}
function cloudQuotaOf(raw) {
  if (!isRec(raw)) return null;
  const meters2 = Array.isArray(raw.meters) ? raw.meters.flatMap((m, i) => quotaMeterOf(m, i) ?? []) : [];
  const error = quotaErrorOf(raw.error);
  const name = typeof raw.name === "string" && raw.name ? { name: raw.name } : {};
  return { accountId: typeof raw.accountId === "string" ? raw.accountId : "", ...name, meters: meters2, ...error ? { error } : {} };
}
var quotaUsed = (m) => Math.min(QUOTA_FULL, Math.max(0, m.percent ?? (m.limit > 0 ? m.used / m.limit * QUOTA_FULL : 0)));
function cloudQuotaLeft(raw) {
  const q = cloudQuotaOf(raw);
  if (!q || q.error || !q.meters.length) return void 0;
  return Math.round(Math.min(...q.meters.map((m) => QUOTA_FULL - quotaUsed(m))));
}
var CLOUD_QUOTA_WATCH_MS = 20 * 6e4;
var CLOUD_QUOTA_STALE_MS = 30 * 6e4;

// protocol/src/v1/agent-quota.ts
var QUOTA_ERROR_RE = /额度|配额|余额不足|quota|insufficient|credit|usage limit|limit reached|exhausted/i;
var quotaErrorLike = (err) => QUOTA_ERROR_RE.test(err);
var quotaPick = (list) => list.filter((c) => c.left >= PICK_LEFT_MIN).reduce((best, c) => !best || c.left > best.left ? c : best, void 0);

// protocol/src/v1/plugin-hxoa.ts
var PATH_HXOA = `${API_V1}/hxoa`;
var PATH_HXOA_ONE = `${API_V1}/hxoa/{id}`;
var PATH_HXOA_STATE = `${API_V1}/hxoa/{id}/state`;
var PATH_HXOA_BROWSE = `${API_V1}/hxoa/{id}/browse`;
var PATH_HXOA_MKDIR = `${API_V1}/hxoa/{id}/mkdir`;
var PATH_HXOA_WS = `${API_V1}/hxoa/{id}/workspaces`;
var PATH_HXOA_WS_ONE = `${API_V1}/hxoa/{id}/workspaces/{ws}`;
var PATH_HXOA_WS_TOKENS = `${API_V1}/hxoa/{id}/workspaces/{ws}/tokens`;
var PATH_HXOA_WS_HOME = `${API_V1}/hxoa/{id}/workspaces/{ws}/home`;
var PATH_HXOA_TOKEN = `${API_V1}/hxoa/{id}/tokens/{tok}`;
var PATH_HXOA_TOKEN_PROMPT = `${API_V1}/hxoa/{id}/tokens/{tok}/prompt`;
var PATH_HXOA_TOKEN_MERGE = `${API_V1}/hxoa/{id}/tokens/{tok}/merge`;

// protocol/src/v1/plugin-hxoa-pick.ts
var PATH_HXOA_ORDER = `${API_V1}/hxoa/order`;
var PATH_CTX_WORKSPACES = `${PATH_CTX}/workspaces`;
var PATH_CTX_WORKSPACES_GRANT = `${PATH_CTX_WORKSPACES}/grant`;
var PATH_HXOA_AGENT_WS = `${API_V1}/hxoa/agent-ws/{gateway}/{account}`;
var PATH_HXOA_GRANT_WS = `${API_V1}/hxoa/grant-ws/{id}`;

// protocol/src/v1/ws-ready.ts
var PATH_CTX_WS_CHECK = `${PATH_CTX_WORKSPACES}/check`;
var WS_FIX_LABEL = "取消并重新接入";
var wsFixCmd = (grantId) => `hxaioa ctx reconnect ${grantId}`;
var wsBlockLine = (block, grantId) => `${block}; 一键修复: ${WS_FIX_LABEL}${grantId ? ` (${wsFixCmd(grantId)})` : ""}`;

// protocol/src/v1/ctx-bridges.ts
var PATH_CTX_BRIDGES = `${PATH_CTX}/bridges`;
var WAIT_JOIN = "接入说明已送达, 还没报到";
var WAIT_DELIVER = "接入说明还在送";
var QUEUED = "排队中";
var MINUTE_MS = 6e4;
var CTX_BRIDGE_JOIN_MS = 15 * MINUTE_MS;
var JOIN_LATE_HEAD = "接入说明送达";
var joinLate = (min) => `${JOIN_LATE_HEAD} ${min} 分钟没报到, 不算忙, 可换人 (hxaioa ctx swap)`;
function ctxBridgeState(g, last, now) {
  if (g.joined && g.wsFailed && g.wsBlock) return { state: "error", reason: wsBlockLine(g.wsBlock, g.id) };
  if (!g.joined) {
    if (!g.delivered || now - g.delivered < CTX_BRIDGE_JOIN_MS) return { state: "pending", reason: g.delivered ? WAIT_JOIN : WAIT_DELIVER };
    if (last?.state === "queued" || last && ctxBridgeTurnOpen(last, now)) return { state: "working", ...last.live ? { reason: last.live } : last.state === "queued" ? { reason: QUEUED } : {} };
    const late = joinLate(Math.floor((now - g.delivered) / MINUTE_MS));
    return { state: "timeout", reason: g.autoSwap ? `${late}; ${g.autoSwap.why}` : late };
  }
  if (!last) return { state: "idle" };
  if (last.state === "queued") return { state: "working", reason: last.live || QUEUED };
  if (last.state === "failed") return { state: "error", ...last.reason ? { reason: last.reason } : {} };
  if (ctxBridgeTurnOpen(last, now)) return { state: "working", ...last.live ? { reason: last.live } : {} };
  return last.state === "forwarded" ? { state: "timeout" } : { state: "idle" };
}

// protocol/src/v1/cloud-agent-shape.ts
var obj = (v) => typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
var str = (v) => typeof v === "string" ? v.trim() : "";
var cloudAgentBusy = (a, now = Date.now()) => (a.status === "busy" || !!a.activity) && !(a.lastActivityAt !== void 0 && now - a.lastActivityAt > CLOUD_AGENT_ACTIVITY_STALE_MS);
var platformOf = (raw) => (str(raw.platform) || str(raw.platformId)).toLowerCase();
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
var rows = (v) => Array.isArray(v) ? v.map(obj) : [];
function account(raw) {
  const id = str(raw.id);
  return { id, name: str(raw.displayName) || str(raw.handle) || id, handle: str(raw.handle), status: str(raw.status) || "offline", ...platformOf(raw) ? { platform: platformOf(raw) } : {}, ...raw.localLocked === true ? { localLocked: true } : {} };
}
function group(raw) {
  const order = num(raw.order);
  return { id: str(raw.id), name: str(raw.name), ...typeof raw.collapsed === "boolean" ? { collapsed: raw.collapsed } : {}, ...str(raw.parentId) ? { parentId: str(raw.parentId) } : {}, ...order !== void 0 ? { order } : {}, ...raw.localLocked === true ? { localLocked: true } : {}, ...raw.localUsage === true ? { localUsage: true } : {} };
}
function groupLocalLocked(groups, groupId) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const seen = /* @__PURE__ */ new Set();
  for (let g = groupId ? byId.get(groupId) : void 0; g && !seen.has(g.id); g = g.parentId ? byId.get(g.parentId) : void 0) {
    seen.add(g.id);
    if (g.localLocked === true || g.name === CLOUD_AGENT_LOCAL_LOCK_LEAF) return true;
  }
  return false;
}
function isLocalLockedAgent(ws, target) {
  if (target.localLocked === true) return true;
  if (groupLocalLocked(ws.groups, target.groupId)) return true;
  const acc = ws.accounts.find((x) => x.id === target.accountId);
  if (acc?.localLocked === true) return true;
  const handle = (acc?.handle ?? "").trim().toLowerCase();
  return !!handle && (ws.localLocks ?? []).some((h) => h.trim().toLowerCase() === handle);
}
var [AIOA, , IDLE] = CLOUD_AGENT_ROOT_GROUPS;
var CLOUD_AGENT_ROOT_IDS = new Set(CLOUD_AGENT_ROOT_GROUPS.map((g) => g.id));
var FLAT_MOVES = {
  "[工作区]": { parentId: IDLE.id, name: "满额度" },
  满额度: { parentId: IDLE.id, name: "满额度" },
  AIOA: { parentId: AIOA.id, name: "待命" },
  待命: { parentId: AIOA.id, name: "待命" },
  额度0: { parentId: IDLE.id, name: "额度0" }
};
function migrateGroups(groups) {
  const flat = groups.filter((g) => !g.parentId && !CLOUD_AGENT_ROOT_IDS.has(g.id));
  const roots = CLOUD_AGENT_ROOT_GROUPS.filter((r) => !groups.some((g) => g.id === r.id));
  if (!flat.length && !roots.length) return groups;
  const moved = groups.map((g) => {
    if (g.parentId || CLOUD_AGENT_ROOT_IDS.has(g.id)) return g;
    const to = FLAT_MOVES[g.name] ?? { parentId: IDLE.id, name: g.name };
    return { ...g, parentId: to.parentId, name: to.name };
  });
  return [...roots.map((r, i) => ({ id: r.id, name: r.name, order: i })), ...moved];
}
function agent(raw) {
  return {
    id: str(raw.id),
    name: str(raw.name) || str(raw.id),
    groupId: str(raw.groupId),
    accountId: str(raw.activeAccountId),
    ...raw.localLocked === true ? { localLocked: true } : {},
    ...str(raw.activeSessionId) ? { sessionId: str(raw.activeSessionId) } : {},
    ...str(raw.activeSessionTitle) ? { sessionTitle: str(raw.activeSessionTitle) } : {},
    ...raw.activityBusy === true ? { status: "busy" } : {},
    ...str(raw.activityText) ? { activity: str(raw.activityText) } : {},
    ...str(raw.avatarShape) ? { avatarShape: str(raw.avatarShape) } : {},
    ...str(raw.avatarColor) ? { avatarColor: str(raw.avatarColor) } : {},
    ...typeof raw.pinned === "boolean" ? { pinned: raw.pinned } : {},
    ...num(raw.lastActivityAt) !== void 0 ? { lastActivityAt: num(raw.lastActivityAt) } : {}
  };
}
function normalizeWorkspace(raw) {
  const root = obj(obj(raw).workspace ?? raw);
  return {
    groups: migrateGroups(rows(root.groups).map(group).filter((g) => g.id && g.name)),
    agents: rows(root.bots).map(agent).filter((a) => a.id),
    accounts: Object.entries(obj(root.accounts)).map(([k, v]) => {
      const o = obj(v);
      return account(o.id ? o : { ...o, id: k });
    }),
    ...Array.isArray(root.localLocks) ? { localLocks: root.localLocks.map((h) => str(h)).filter(Boolean) } : {},
    ...num(root.updatedAtMs) !== void 0 ? { updatedAt: num(root.updatedAtMs) } : {},
    ...num(root.groupsRev) !== void 0 ? { rev: num(root.groupsRev) } : {}
  };
}
var PAIRS = [
  { used: "dailyUsed", limit: "dailyLimit", id: "daily", label: "今日额度", unit: "token" },
  { used: "poolUsed", limit: "poolLimit", id: "pool", label: "周期额度", unit: "token" },
  { used: "usedTokens", limit: "limitTokens", id: "tokens", label: "Token 额度", unit: "token" },
  { used: "used", limit: "limit", id: "used", label: "额度", unit: "count" },
  { used: "used", limit: "total", id: "total", label: "总额度", unit: "count" },
  { used: "spent", limit: "budget", id: "budget", label: "预算", unit: "count" }
];
var RESET_KEYS = ["resetAt", "periodEnd", "renewAt", "expiresAt"];
var OWN_RESET = ["ResetsAt", "ResetAt"];
var prefixOf = (usedKey) => usedKey.replace(/Used$/, "");
function resetAt(raw, usedKey = "") {
  const prefix = prefixOf(usedKey);
  const own = prefix && prefix !== usedKey ? OWN_RESET.map((s) => prefix + s) : [];
  for (const key of [...own, ...RESET_KEYS]) {
    const n = num(raw[key]);
    if (n !== void 0) return n < 1e12 ? n * 1e3 : n;
    const s = str(raw[key]);
    if (s) {
      const t = Date.parse(s);
      if (Number.isFinite(t)) return t;
    }
  }
  return void 0;
}
function collect(value, out, depth = 0) {
  if (depth > 8 || value === null || value === void 0) return;
  if (Array.isArray(value)) {
    for (const item of value) collect(item, out, depth + 1);
    return;
  }
  if (typeof value !== "object") return;
  const raw = value;
  for (const pair of PAIRS) {
    const used = num(raw[pair.used]);
    const limit = num(raw[pair.limit]);
    if (used === void 0 || limit === void 0 || limit <= 0) continue;
    const id = pair.id;
    if (out.some((m) => m.id === id && m.used === used && m.limit === limit)) continue;
    const reset = resetAt(raw, pair.used);
    out.push({ id, label: pair.label, used, limit, unit: pair.unit, percent: Math.min(100, Math.round(used / limit * 100)), ...reset !== void 0 ? { resetAt: reset } : {} });
  }
  for (const [key, item] of Object.entries(raw)) {
    if (typeof item === "object" && item !== null) collect(item, out, depth + 1);
    else if (typeof item === "number" && /(percent|ratio)$/i.test(key) && item >= 0 && item <= 100) {
      const pct = Math.round(/ratio$/i.test(key) && item <= 1 ? item * 100 : item);
      const id = key.replace(/(percent|ratio)$/i, "").toLowerCase() || "percent";
      if (!out.some((m) => m.id === id && m.used === pct)) out.push({ id, label: "使用率", used: pct, limit: 100, unit: "percent", percent: pct });
    }
  }
}
function normalizeMeters(raw) {
  const out = [];
  collect(raw, out);
  return out;
}
function normalizeQuotaAccount(raw) {
  const root = obj(raw);
  const accountId = str(root.accountId);
  const name = str(root.name) || str(root.displayName);
  const label = name ? { name } : {};
  if (root.error) {
    const error = obj(root.error);
    return { accountId, ...label, meters: [], error: str(error.message) || str(root.error) || "额度查询失败" };
  }
  return { accountId, ...label, meters: normalizeMeters(root.quota ?? raw) };
}
function normalizeQuotaReport(raw) {
  const root = obj(raw);
  const rows2 = Array.isArray(root.quotas) ? root.quotas : root.accountId ? [root] : root.quota !== void 0 || root.meters !== void 0 || Object.keys(root).some((key) => /used|limit/i.test(key)) ? [{ accountId: "default", quota: root.quota ?? root }] : [];
  const accounts = rows2.map(normalizeQuotaAccount).filter((a) => a.accountId || a.error);
  const totals = /* @__PURE__ */ new Map();
  for (const account2 of accounts) {
    for (const meter of account2.meters) {
      const prev = totals.get(meter.id);
      if (!prev) {
        totals.set(meter.id, { ...meter });
        continue;
      }
      if (meter.unit === "percent") {
        if (meter.used > prev.used) totals.set(meter.id, { ...meter });
        continue;
      }
      const used = prev.used + meter.used;
      const limit = prev.limit + meter.limit;
      totals.set(meter.id, { ...prev, used, limit, percent: limit > 0 ? Math.min(100, Math.round(used / limit * 100)) : void 0 });
    }
  }
  return { accounts, totals: [...totals.values()] };
}

// protocol/src/v1/agents-rows.ts
var FULL = 100;
var [ATTACHED_ROOT, , IDLE_ROOT] = CLOUD_AGENT_ROOT_GROUPS;
var norm = (v) => v.trim().toLowerCase();
var QUOTA_PENDING = "额度还在取 (网关 /quota 慢), 稍后再查";
var agentKey = (gateway, agentId) => `${gateway}\0${agentId}`;
function groupPath(groups, id) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const names = [];
  const seen = /* @__PURE__ */ new Set();
  for (let g = byId.get(id); g && !seen.has(g.id); g = g.parentId ? byId.get(g.parentId) : void 0) {
    seen.add(g.id);
    names.unshift(g.name);
  }
  return names;
}
function matchGroups(groups, q) {
  const parts = q.split("/").map(norm).filter(Boolean);
  if (!parts.length) return [];
  return groups.filter((g) => g.id === q.trim() || groupPath(groups, g.id).map(norm).slice(-parts.length).join("/") === parts.join("/")).map((g) => g.id);
}
function withChildren(groups, ids) {
  const out = new Set(ids);
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of groups) if (g.parentId && out.has(g.parentId) && !out.has(g.id)) grew = !!out.add(g.id);
  }
  return out;
}
var platformLabel = (p) => p ? p[0].toUpperCase() + p.slice(1) : CTX_DISPATCH_NO_PLATFORM;
var platformOfAccount = (ws, accountId) => ws.accounts.find((x) => x.id === accountId)?.platform;
var runningSet = (runs, now) => new Set(runs.filter((r) => now <= r.until).flatMap((r) => [r.agentId ?? "", r.accountId ?? ""]).filter(Boolean));
function gatewayRowsOf(gw, ws, running, group2, platform, now = Date.now()) {
  const names = new Map(ws.groups.map((g) => [g.id, g.name]));
  const want = group2 ? withChildren(ws.groups, matchGroups(ws.groups, group2)) : null;
  const rows2 = ws.agents.filter((a) => (!want || want.has(a.groupId)) && (!platform || norm(platformOfAccount(ws, a.accountId) ?? "") === norm(platform))).map((a) => {
    const live = cloudAgentBusy(a, now);
    const run = running.has(a.id) || !!a.accountId && running.has(a.accountId);
    const attached = groupPath(ws.groups, a.groupId)[0] === ATTACHED_ROOT.name;
    const localOnly = isLocalLockedAgent(ws, a);
    const plat = platformOfAccount(ws, a.accountId);
    return { gateway: gw.id, gatewayName: gw.name, agentId: a.id, name: a.name, ...a.accountId ? { accountId: a.accountId } : {}, ...plat ? { platform: plat } : {}, ...a.groupId ? { groupId: a.groupId } : {}, ...names.get(a.groupId) ? { group: names.get(a.groupId) } : {}, busy: live || run, ...live ? { busySource: "gateway" } : run ? { busySource: "run" } : {}, ...a.activity ? { activity: a.activity } : {}, ...live && a.lastActivityAt ? { activityAt: a.lastActivityAt } : {}, ...attached ? { attached } : {}, ...localOnly ? { localOnly } : {} };
  });
  const groups = ws.groups.map((g) => ({ gateway: gw.id, id: g.id, name: g.name, ...g.parentId ? { parentId: g.parentId } : {}, count: ws.agents.filter((a) => a.groupId === g.id).length }));
  return { rows: rows2, groups };
}
function ctxBridgesOf(list, now) {
  const bridges = list.filter((g) => g.expires > now).map((g) => {
    const l = g.last;
    const { state, reason } = ctxBridgeState(g, l, now);
    const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, l?.at ?? 0, l?.done ?? 0);
    return { id: g.id, name: g.name, gateway: g.gateway, agentId: g.agentId, room: g.room, ...g.topic ? { topic: g.topic } : {}, state, ...reason ? { reason } : {}, ...l ? { task: { seq: l.seq ?? 0, at: l.at } } : {}, lastActive, expires: g.expires, ...g.wsBlock ? { wsBlock: g.wsBlock } : {} };
  });
  bridges.sort((a, b) => b.lastActive - a.lastActive);
  return { bridges, now };
}
function agentBridgeOf(g, now) {
  const l = g.last;
  const { state, reason } = ctxBridgeState(g, l, now);
  const lastActive = Math.max(g.used ?? 0, g.joined ?? 0, g.delivered ?? 0, l?.at ?? 0, l?.done ?? 0);
  return { id: g.id, name: g.name, room: g.room, ...g.topic ? { topic: g.topic } : {}, state, ...reason ? { reason } : {}, lastActive, ...g.wsBlock ? { wsBlock: g.wsBlock } : {} };
}
var betterBridge = (x, y) => !y || bridgeBusy(x) && !bridgeBusy(y) || bridgeBusy(x) === bridgeBusy(y) && x.lastActive > y.lastActive;
function withBridgesOf(rows2, bridges, refused) {
  for (const a of rows2) {
    const r = refused(a.gateway, a.agentId);
    if (r) a.refused = r;
    const b = bridges.get(agentKey(a.gateway, a.agentId));
    if (!b) continue;
    a.bridge = b;
    if (bridgeBusy(b) && !a.busy) Object.assign(a, { busy: true, busySource: "bridge" });
    if (b.state === "error" && quotaErrorLike(b.reason ?? "")) a.quotaOut = true;
  }
}
function meters(q) {
  return q.meters.map((m) => ({ label: m.label, used: m.unit === "percent" ? m.percent ?? m.used : m.used, limit: m.unit === "percent" ? FULL : m.limit, unit: m.unit }));
}
function withAgentQuota(a, q) {
  if (!q) return;
  if (q.error) a.quotaError = q.error;
  const left = cloudQuotaLeft(q);
  if (left === void 0) return;
  a.quotaLeft = left;
  a.quotaFull = left >= FULL;
  a.quotaMeters = meters(q);
}
function readingOut(q) {
  if (!q || cloudQuotaLeft(q) !== 0) return void 0;
  const at = q.meters.filter((m) => m.unit === "percent" ? (m.percent ?? m.used) >= 100 : m.limit > 0 && m.used >= m.limit).flatMap((m) => m.resetAt ? [m.resetAt] : []);
  return at.length ? Math.max(...at) : null;
}
function markRowsOf(rows2, quotas, marked, now) {
  const out = [];
  for (const a of rows2) {
    const read = a.accountId ? readingOut(quotas.get(a.accountId)) : void 0;
    const until = marked(a.gateway, a.agentId) ?? (read === void 0 ? void 0 : read ?? now + CTX_QUOTA_OUT_HOLD_MS);
    if (until === void 0) continue;
    a.quotaOut = true;
    a.quotaResetAt = until;
    if (!a.busy && a.group !== CTX_QUOTA_OUT_LEAF) out.push(a.agentId);
  }
  return out;
}
function recycleFree(ws, groups, a, want, bridged, running, held = /* @__PURE__ */ new Set()) {
  if (!want.has(a.id) || held.has(a.id) || bridged.has(a.id) || cloudAgentBusy(a) || running.some((r) => r.agentId === a.id || !!a.accountId && r.accountId === a.accountId)) return void 0;
  const path = groupPath(groups, a.groupId);
  const platform = platformLabel(ws.accounts.find((x) => x.id === a.accountId)?.platform);
  if (path[0] !== ATTACHED_ROOT.name && path[0] !== IDLE_ROOT.name) return void 0;
  return path.join("/") === [IDLE_ROOT.name, platform, CTX_QUOTA_OUT_LEAF].join("/") ? void 0 : platform;
}

// protocol/src/v1/agents-book.ts
var MIN = 6e4;
var HOUR2 = 60 * MIN;
var QUOTA_KNOWN_MS = 6 * HOUR2;
var QUOTA_REFRESH_MS = 3 * HOUR2;
var QUOTA_FAIL_MS = 2 * HOUR2;
var QUOTA_WHOLE_OFF_MS = 30 * MIN;
var QUOTA_RETRY_MS = 10 * MIN;
var FILL_MAX = 24;
var PICK_FILL_MAX = 3;
var PICK_FILL_MS = 6e3;
var QUOTA_FILLING = "额度还没读到 (逐个补读中), 稍后再查";
var QUOTA_WHOLE_OFF = "整份 /quota 太慢已暂停 30 分钟, 额度改逐个补读";
function bookKnown(b, accountId, now) {
  const hit = b.rows.get(accountId);
  return hit && now - hit.at < QUOTA_KNOWN_MS ? hit.q : void 0;
}
function bookFail(b, accountId, now) {
  const f = b.fails.get(accountId);
  return f && now < f.until ? f.error : void 0;
}
var failUntil = (at, soft) => at + (soft ? QUOTA_RETRY_MS : QUOTA_FAIL_MS);
function bookFillView(b, now) {
  const rows2 = [...b.rows.values()].filter((r) => now - r.at < QUOTA_KNOWN_MS);
  const fails = [...b.fails.values()].filter((f) => now < f.until);
  const oldest = rows2.reduce((m, r) => Math.min(m, r.at), now);
  return { known: rows2.length, failing: fails.length, softFailing: fails.filter((f) => f.until - f.at <= QUOTA_RETRY_MS).length, tried: [...b.tried.values()].filter((at) => now - at < QUOTA_RETRY_MS).length, ...rows2.length ? { oldestMin: Math.round((now - oldest) / 6e4) } : {} };
}
function bookDueAt(b, accountId, now) {
  if (bookFail(b, accountId, now) !== void 0) return void 0;
  const tried = b.tried.get(accountId);
  if (tried !== void 0 && now - tried < QUOTA_RETRY_MS) return void 0;
  const at = b.rows.get(accountId)?.at;
  if (at === void 0) return 0;
  return now - at >= QUOTA_REFRESH_MS ? at : void 0;
}
var fillCandidate = (a) => !!a.accountId && !a.busy && !a.quotaOut && !a.refused && !a.localOnly;
function dueRows(rows2, bookOf, now) {
  const byGw = /* @__PURE__ */ new Map();
  for (const a of rows2) {
    const due = fillCandidate(a) ? bookDueAt(bookOf(a.gateway), a.accountId, now) : void 0;
    if (due === void 0) continue;
    const list = byGw.get(a.gateway) ?? (byGw.set(a.gateway, []), byGw.get(a.gateway));
    list.push({ a, due });
  }
  return new Map([...byGw].map(([gw, l]) => [gw, l.sort((x, y) => Number(!!y.a.attached) - Number(!!x.a.attached) || x.due - y.due).map((x) => x.a)]));
}
function pickFillRows(rows2, bookOf, now) {
  if (dispatchPickCore([...rows2]).pick.length) return [];
  const tried = (a) => bookOf(a.gateway).tried.get(a.accountId) ?? 0;
  return rows2.filter((a) => fillCandidate(a) && a.quotaLeft === void 0 && bookFail(bookOf(a.gateway), a.accountId, now) === void 0).sort((x, y) => Number(!!y.attached) - Number(!!x.attached) || tried(x) - tried(y)).slice(0, PICK_FILL_MAX);
}
function backfillRows(rows2, whole, bookOf, now, note) {
  const used = /* @__PURE__ */ new Map();
  for (const a of rows2) {
    if (!a.accountId || a.quotaLeft !== void 0) continue;
    const b = bookOf(a.gateway);
    const w = whole.get(a.accountId);
    const q = (w && cloudQuotaLeft(w) !== void 0 ? w : void 0) ?? bookKnown(b, a.accountId, now) ?? w;
    if (q && cloudQuotaLeft(q) !== void 0) delete a.quotaError;
    if (q) used.set(a.accountId, q);
    withAgentQuota(a, q ?? (note ? { accountId: a.accountId, meters: [], error: bookFail(b, a.accountId, now) ?? QUOTA_FILLING } : void 0));
  }
  return used;
}

// protocol/src/v1/quant.ts
var QUANT_CLEAN_FROM = Date.UTC(2026, 11, 27);
var QUANT_PREV_FROM = QUANT_CLEAN_FROM + 6 * 864e5;
var QUANT_NO_BASE = `上一期没有同口径记录 (每日汇总 ${new Date(QUANT_CLEAN_FROM).toISOString().slice(0, 10)} 起记), ${new Date(QUANT_PREV_FROM).toISOString().slice(0, 10)} 起有对照`;

// protocol/src/v1/dispatch-fail.ts
var DISPATCH_FAIL_LABEL = { policy_refused: "策略拒接", no_workspace: "工作区没开", no_quota: "没额度", no_auth: "没登录", timeout: "超时没回应" };
var DISPATCH_REFUSE_TTL_MS = 30 * 6e4;
var refusedLive = (r, now) => now - r.at < DISPATCH_REFUSE_TTL_MS;
var DISPATCH_REFUSED_MARK = `拒接 · 正在重接, ${DISPATCH_REFUSE_TTL_MS / 6e4} 分钟内不另派`;
var PATH_DISPATCH_FAILS = `${API_V1}/dispatch/fails`;
var LABELS = Object.values(DISPATCH_FAIL_LABEL).join("|");
var LABEL_RE = new RegExp(`(?:${LABELS})\\s*[:：=]?\\s*\\d+|["'“‘「『【《(（\\[](?:${LABELS})["'”’」』】》)）\\]]|(?:${LABELS})(?=\\s*[这那]?一?(?:类|栏|项|列|块|分类|计数|名单))`, "g");
var TIMEOUT_REASONS = [MENTION_REASON.timeout, BRIDGE_REASON.unstarted, BRIDGE_REASON.stalled];
var DISPATCH_DECLINE_RE = /^它回复(工作区没开|拒绝接活) \("([\s\S]*?)…?"\)/;

// protocol/src/v1/agents-mirror.ts
var AGENTS_FILL_WAIT_MS = 8e3;
function bridgesOf(m, now) {
  const out = /* @__PURE__ */ new Map();
  for (const g of m.bridges) {
    if (g.expires <= now) continue;
    const b = agentBridgeOf(g, now);
    const k = agentKey(g.gateway, g.agentId);
    if (betterBridge(b, out.get(k))) out.set(k, b);
  }
  return out;
}
var markOf = (m, now) => (gateway, agentId) => {
  const until = m.marks.find((x) => x.gateway === gateway && x.agentId === agentId)?.until;
  return until !== void 0 && until > now ? until : void 0;
};
function booksOf(m, reads = []) {
  const out = /* @__PURE__ */ new Map();
  for (const b of m.books) {
    const rows2 = new Map(b.rows.map(([id, at, q]) => [id, { q, at }]));
    const fails = new Map(b.fails.map(([id, error, at, until]) => [id, { error, at, until }]));
    out.set(b.gateway, { rows: rows2, fails, tried: new Map(b.tried), off: b.off, next: b.next, total: b.total, ...b.last ? { last: b.last } : {} });
  }
  for (const r of reads) {
    const b = out.get(r.gateway);
    if (!b) continue;
    const rows2 = b.rows;
    const fails = b.fails;
    const tried = b.tried;
    if (r.q !== void 0) {
      const q = normalizeQuotaAccount(r.q);
      if (!q.accountId) q.accountId = r.accountId;
      const ok = !q.error && cloudQuotaLeft(q) !== void 0;
      if (ok && (rows2.get(r.accountId)?.at ?? -1) < r.at) rows2.set(r.accountId, { q, at: r.at }), fails.delete(r.accountId);
      if (!ok) fails.set(r.accountId, { error: q.error || NO_READING, at: r.at, until: failUntil(r.at, false) });
    } else if (r.error !== void 0) fails.set(r.accountId, { error: r.error, at: r.at, until: failUntil(r.at, r.soft === true) });
    if ((tried.get(r.accountId) ?? -1) < r.at) tried.set(r.accountId, r.at);
    b.next = b.next.filter((id) => id !== r.accountId);
  }
  return out;
}
var NO_READING = "网关没给额度读数";
function wholeInto(books, gw, raw, at) {
  const map = new Map(raw === void 0 ? [] : normalizeQuotaReport(raw).accounts.filter((a) => a.accountId).map((a) => [a.accountId, a]));
  const b = books.get(gw) ?? (books.set(gw, { ...EMPTY, rows: /* @__PURE__ */ new Map(), fails: /* @__PURE__ */ new Map(), tried: /* @__PURE__ */ new Map(), next: [], total: { ...EMPTY.total } }), books.get(gw));
  const rows2 = b.rows;
  for (const q of map.values()) if (cloudQuotaLeft(q) !== void 0 && (rows2.get(q.accountId)?.at ?? -1) < at) rows2.set(q.accountId, { q, at }), b.fails.delete(q.accountId);
  return map;
}
var EMPTY = { rows: /* @__PURE__ */ new Map(), fails: /* @__PURE__ */ new Map(), tried: /* @__PURE__ */ new Map(), off: 0, next: [], total: { ok: 0, hard: 0, soft: 0, late: 0 } };
function composeAgents(src, q, now, done = /* @__PURE__ */ new Set()) {
  const m = src.mirror;
  if (!m.core) return { fallback: "aop" };
  const bridges = bridgesOf(m, now);
  const refused = (gw, id) => m.refused.find((x) => x.gateway === gw && x.agentId === id && refusedLive(x.r, now))?.r;
  const marked = markOf(m, now);
  const books = booksOf(m, src.reads);
  const bookOf = (gw) => books.get(gw) ?? EMPTY;
  const withQuota = q.quota || !!q.full;
  const errors = [];
  const groups = [];
  const lists = [];
  for (const gw of m.gateways) {
    const s = src.gw[gw.id];
    if (!s || s.wsError !== void 0 || s.ws === void 0) return { fallback: "ws" };
    const ws = normalizeWorkspace(s.ws);
    const r = gatewayRowsOf(gw, ws, runningSet(m.runs[gw.id] ?? [], now), q.group, q.platform, now);
    withBridgesOf(r.rows, bridges, refused);
    groups.push(...r.groups);
    lists.push(r.rows);
    if (!withQuota) {
      markRowsOf(r.rows, /* @__PURE__ */ new Map(), marked, now);
      continue;
    }
    let whole = /* @__PURE__ */ new Map();
    if (bookOf(gw.id).off <= now) {
      if (s.quotaError !== void 0 || s.quota === void 0 && !s.quotaPending) return { fallback: "whole" };
      whole = wholeInto(books, gw.id, s.quota, s.quotaAt ?? now);
      if (s.quotaPending) errors.push({ gateway: gw.id, error: QUOTA_PENDING });
    } else errors.push({ gateway: gw.id, error: QUOTA_WHOLE_OFF });
    const out = markRowsOf(r.rows, backfillRows(r.rows, whole, bookOf, now, true), marked, now);
    if (out.length) {
      const want = new Set(out);
      const bridged = new Set(m.targets.filter((g) => g.gateway === gw.id && g.expires > now).map((g) => g.agentId));
      const running = (m.runs[gw.id] ?? []).filter((x) => now <= x.until);
      const held = new Set((m.recycled ?? []).filter((x) => x.gateway === gw.id && x.until > now).map((x) => x.agentId));
      if (ws.agents.some((a) => recycleFree(ws, ws.groups, a, want, bridged, running, held))) return { fallback: "recycle" };
    }
  }
  const all = lists.flat();
  if (withQuota) {
    if (!done.has("fill")) {
      const due = dueRows(all, bookOf, now);
      const reads = [];
      for (const gw of m.gateways) {
        const next = bookOf(gw.id).next;
        const more = (due.get(gw.id) ?? []).filter((a) => !next.includes(a.accountId)).slice(0, FILL_MAX);
        reads.push(...next.map((accountId) => ({ gateway: gw.id, accountId })), ...more.map((a) => ({ gateway: gw.id, accountId: a.accountId })));
      }
      if (reads.length) return { ask: { stage: "fill", reads, waitMs: AGENTS_FILL_WAIT_MS } };
    }
    const used = lists.map((rows2) => backfillRows(rows2, /* @__PURE__ */ new Map(), bookOf, now, false));
    if (q.pick && !done.has("pick")) {
      const list = pickFillRows(all, bookOf, now);
      if (list.length) return { ask: { stage: "pick", reads: list.map((a) => ({ gateway: a.gateway, accountId: a.accountId })), waitMs: PICK_FILL_MS } };
    }
    lists.forEach((rows2, i) => markRowsOf(rows2, new Map([...used[i], ...backfillRows(rows2, /* @__PURE__ */ new Map(), bookOf, now, false)]), marked, now));
  }
  const agents = all.filter((a) => !q.full || a.quotaFull === true);
  const quotaFill = withQuota ? [...new Set(all.map((a) => a.gateway))].map((gateway) => {
    const b = bookOf(gateway);
    return { gateway, ...bookFillView(b, now), total: { ...b.total }, ...b.last ? { last: b.last } : {} };
  }) : [];
  const reply = { agents, ...groups.length ? { groups } : {}, ...errors.length ? { errors } : {}, ...quotaFill.length ? { quotaFill } : {} };
  return { reply: q.pick ? { ...reply, ...dispatchPickCore(reply.agents), fails: m.fails } : reply };
}

// protocol/src/v1/agent-swap.ts
var SAME_RETRIES = 1;
var AMPLE_BONUS = 2e3;
var SAME_PLATFORM_BONUS = 1e3;
var AUTO_SWAP_MAX = 2;
var idOf = (a) => `${a.gateway}/${a.agentId}`;
function swapCause(b) {
  if (b.state === "timeout") return "unconfirmed";
  if (b.state !== "error") return void 0;
  return b.quotaLeft === 0 || quotaErrorLike(b.reason ?? "") ? "quota" : "502";
}
var swapReinitWs = (b) => b.state === "error" && !!b.wsBlock && !!b.reason?.startsWith(b.wsBlock);
var swapReinitFirst = (b) => b.state === "error" && DISPATCH_DECLINE_RE.test(b.reason ?? "") || swapReinitWs(b);
function swapCandidates(agents, origin, bridged) {
  const o = agents.find((a) => idOf(a) === idOf(origin));
  return agents.filter((a) => idOf(a) !== idOf(origin) && !bridged.has(idOf(a)) && pickTier({ busy: false, ...a }) !== void 0).map((a) => ({ id: idOf(a), name: a.name, left: a.quotaLeft + (quotaAmple(a) ? AMPLE_BONUS : 0) + (o?.platform && a.platform === o.platform ? SAME_PLATFORM_BONUS : 0) }));
}
function dispatchFailCore(x) {
  if ((x.cause === "network" || x.cause === "502") && x.attempt <= SAME_RETRIES) return { retry: true };
  const to = quotaPick(x.candidates);
  return to ? { to: to.id } : { skip: true };
}
var SWAP_NONE = { candidate: "没有不忙, 额度够, 不在别的桥接里的", skip: "切点放弃换人", spent: `已自动换过 ${AUTO_SWAP_MAX} 次`, base: "服务刚重启还没收到过外接令牌请求, 下一轮对账再换", hold: "议题卡写明在等主人或本人动作, 点头前不换" };
export {
  composeAgents,
  ctxBridgesOf,
  dispatchFailCore,
  pickBlock,
  pickTier,
  swapCandidates,
  swapCause,
  swapReinitFirst
};
