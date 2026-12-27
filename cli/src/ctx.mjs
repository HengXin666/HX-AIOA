// hxaioa ctx: 外接令牌 (#266), 给外部编程 Agent 查过滤后的聊天上下文, 阻塞等 @, 回帖
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { ctxPath, loadCtx, loadCtxState, saveCtxProfile, saveCtxState } from "./config.mjs";
import { reportFailed, sendWithFiles, uploadFile } from "./attach.mjs";
import { awaitReply } from "./ctx-await.mjs";
import { subscribe } from "./ctx-sub.mjs";
import { DISPATCH_SUB, receipt } from "./ctx-dispatch.mjs";
import { BRIDGES_SUB } from "./ctx-bridges.mjs";
import { IDLE_SUB, IDLE_USAGE, RECEIPTS_SUB } from "./ctx-receipts.mjs";
import { SWAP_SUB } from "./ctx-swap.mjs";
import { POOL_SUB } from "./ctx-pool.mjs";
import { LEGACY_SUB, LEGACY_USAGE } from "./ctx-legacy.mjs";
import { handoffSub } from "./ctx-handoff.mjs";
import { kbSub } from "./ctx-kb.mjs";
import { grant } from "./ctx-grant.mjs";
import { REACT_USAGE, react, reactions } from "./ctx-react.mjs";
import { VOTE_USAGE, vote } from "./ctx-vote.mjs";
import { EDIT_USAGE, edit, pathCtxEdit } from "./ctx-edit.mjs";
import { PIN_USAGE, pin, pins, unpin } from "./ctx-pin.mjs";
import { CONTEXT_USAGE, context, contextPrefix, ctxRoute } from "./ctx-context.mjs";
import { BOARD_USAGE, board } from "./ctx-board.mjs";
import { TODOS_USAGE, todos, todosQuery, todosText } from "./ctx-todos.mjs";
import { CF_USAGE, cf } from "./ctx-cf.mjs";
import { FILE_USAGE, file } from "./ctx-file.mjs";
import { mcp } from "./ctx-mcp.mjs";
import { PATH_CTX, PATH_CTX_WORKING, listen } from "./ctx-listen.mjs";
import { streamWatch } from "./ctx-watch.mjs";
import { ago } from "./format.mjs";
import { ApiError, call, enc, longPollTimeout } from "./http.mjs";
import { CTX_FULL_CHARS, PATH_CTX_FILES, PATH_CTX_FILE_COMMIT, TOPIC_FIELD_TEXT, TOPIC_STATUS_TEXT } from "./proto.mjs";
import { autoSelfcheck, workspaces } from "./workspaces.mjs";
import { PATH_CTX_RELAY, profileRelay } from "./relay.mjs";

const FORMAT_TEXT = "text";
const FORMAT_JSON = "json";
const HEADER_CURSOR = "X-Ctx-Cursor";
// 契约没写 text 格式怎么带 gap; 服务端给了这个头就认, 没给时只有 --json 能看到 gap
const HEADER_GAP = "X-Ctx-Gap";
const HEADER_ROOM = "X-Ctx-Room";
const DEFAULT_PAGE = 50;
const CTX_MENTION = "ctx:";
const CTX_ID_PREFIX = "ctx_";
// 与服务端 CTX_CID_MAX 一致 (#332)
const CID_MAX = 128;
const PATH_TOPICS = "/topics";
const TOPIC_KIND = [
  [/^https?:\/\/github\.com\/[^/]+\/[^/]+\/issues\/\d+/, "issue"],
  [/^https?:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/, "pr"],
];
const URL_RE = /^https?:\/\/\S+$/;
const EDIT_CLIP = 60;
const NOT_LOGGED = "还没登录: 先运行 hxaioa ctx login <服务地址> <hxc_令牌>";

const USAGE = `用法:
  hxaioa ctx login <服务地址> <hxc_令牌>
  hxaioa ctx me | rooms
  hxaioa ctx workspaces [--prompt 名字]   能用的工作区与该连哪台 (同 hxaioa workspaces)
  hxaioa ctx workspaces new|check <名字> [--near 工作区] [--repo owner/name] [--project 项目]   开通工作区 / 只核验 (要 provision)
  hxaioa ctx done                  办完结束: 吊销这把令牌并清掉本档登录
  hxaioa ctx register --name <名字> [--purpose 用途] [--project 项目] [--account 宿主/账号] [--room 群] [--save 档]
                                   令牌有 register 权限时给自己 (或别的云 Agent) 自助接入, 新令牌默认换进本档
  hxaioa ctx grant ls | set <令牌 id> [--name 名字] [--scope room:<群>[#议题]|project:j:..|domain:d:..|workspace:w:..] [--perms read,send,...]
                                   有 register 时管自己接进来的子接入: 列出, 改名, 改范围, 改权限; 不能改自己, 不超过自己
  hxaioa ctx handoff [set --progress 文字 --conclusions 文字 --todos 文字 --memory 文字]
                                   看 / 更新存在 HX-AIOA 的交接包 (只改给了的段); 换对话, 重置或换人接手时带给下一位
  hxaioa ctx kb "<问句>" [--source topic,handoff,pick] [--limit n] [--json]
                                   查工作区知识库 (议题卡, 自己的交接包); 说 "之前定过" 前先查, 回复里写 [kb:来源:引用]
  hxaioa ctx read <群> [--around seq|时间] [--before n] [--after n] [--limit n]
  hxaioa ctx thread <seq> [--around n] | bundle <seq>
  hxaioa ctx search <关键词> [--room 群] [--from 名字] [--has file] [--after 时间] [--before 时间] [--limit n]
  hxaioa ctx listen [--follow] [--exec 命令] [--timeout 秒] [--poll [--wait 秒]] [--no-context]
                                   触发包首部有 shared= (群里写过共享上下文, #2172) 时交出前自动装载并回执, 装载结果前置在包前; --no-context 关掉
                                   --follow (0.9.29 起, #1166): 常驻, 一条连接依次交出每条触发 (打印或 --exec, 命令非 0 只记一行接着等), 不用 while 循环反复建连
  hxaioa ctx watch [--mention-only] [--room 群[,群]] [--topic id[,id]] [--from 名字[,名字]] [--kind text[,file,op_state]] [--cursor n] [--exec 命令] [--poll [--wait 秒]] [--timeout 秒]
                                   全局消息流 (#1033): 常驻一条连接收令牌可读的所有群, 一行一条 NDJSON
                                   ({cursor,room,roomTitle,topicId,seq,from,fromName,text,mentionsMe,kind,ts,bot}, 图片与文件多带 "fetch":"hxaioa ctx file <seq>", 积压没补全时带 "gap":{from,to});
                                   过滤由服务端执行; 交出 (打印或 --exec 退出 0) 才推进游标, 断线按游标重连不重不漏;
                                   --exec 逐条把那一行从 stdin 交给命令 (AIOA_CTX_SEQ/ROOM/TOPIC/CURSOR), 非 0 时停下并以它退出, 下次从同一条重收;
                                   --cursor 从这个游标之后开始 (默认上次停下的位置, 第一次从现在); 日志只走 stderr, 每行以 "ctx watch: " 开头;
                                   退出码 0 收到 SIGINT/SIGTERM, 1 令牌失效或服务端没有全局流, 2 --timeout 到了, 其它为 --exec 的退出码
                                   派活状态 (#1053, 只 WS): 不带 --kind 或 --kind 含 op_state 时多收 {"kind":"op_state",state,reason?,text,...} 行, stderr 打 text
                                   与 ctx listen 的区别: listen 只等 @ 我的一条触发包就退出; 与 hxaioa watch 的区别: 那个是群密钥, 只看本群
                                   最小监听脚本: hxaioa ctx watch --mention-only --exec 'jq -r "\\(.roomTitle) #\\(.seq) \\(.fromName): \\(.text)"'
  hxaioa ctx working --room <群> [--off]
  hxaioa ctx await <群> --after seq [--topic id] [--from 名字] [--timeout 秒]
                                   派活后挂起等回复 (#998): seq 之后别人一回就打印并退出 (0 有回复, 2 到点没人回, 1 令牌失效或看不到); 只连一条全局流 WS 等推送, 不按秒轮询 (#1044), 断线自动重连
  hxaioa ctx sub <Agent 名|令牌 id[,...]|all> [--room 群] [--seq n] [--follow] [--exec 命令] [--timeout 秒] [--json]
                                   订阅 Agent 的执行 (#1117): 它在跑就等这一回合, 没在跑就等下一回合, 跑完 (done/failed) 立刻唤醒并打印回合结果 (它在起回合那条 @ 下的回复);
                                   只挂一条全局流 WS (kind=op_state), 连上先收在跑回合快照, 重连按快照对账断线期间落定的回合 (state=settled); 不轮询, WS 不通直接退出 1;
                                   --seq 只等那一回合 (已经回过就直接给结果); --follow 常驻, 每回合落定都唤醒一次; --exec 把一行 JSON 从 stdin 交给命令 (AIOA_CTX_AGENT/AGENT_NAME/SEQ/ROOM/STATE), 在里面派下一件;
                                   退出码 0 跑完, 3 失败, 2 --timeout 到了, 1 令牌失效 / 看不到 / WS 不通
  hxaioa ctx send <群> <文字|-> [--reply seq] [--mention 账号id|ctx:<id>[,...]] [--cause seq] [--cid 去重键] [--topic id] [--file 路径 ...]
                                   --file 可写多次: 每个文件一条消息, 正文跟第一个文件走; 图片与普通文件自动判类型, 大文件按服务端给的分片传;
                                   某个文件失败只报它 (stderr, 退出码 1), 其余照发; 上限与存哪由服务端定
${FILE_USAGE}\n${REACT_USAGE}
${VOTE_USAGE}\n${EDIT_USAGE}
${PIN_USAGE}\n${CONTEXT_USAGE}
${BOARD_USAGE}\n${TODOS_USAGE}\n${CF_USAGE}
${LEGACY_USAGE}\n${IDLE_USAGE}
  hxaioa ctx topics <群> [--all]      本群议题: 进行中在前, 按最近动静从新到旧
  hxaioa ctx topic create <群> <标题> --tag <分类> [--goal 文字|-] [--link url] [--anchor seq | --quote seq | --seqs 1,2,3]
                                   开议题 (要 send 权限); --tag 主分类 (新增 / 改进 / 修复 / 调研, 或自定义最多 8 字), 每次都带; 给了 anchor / quote / seqs 就从群流收消息进议题
  hxaioa ctx topic <id> [--before seq] [--limit n]   议题卡 + 议题里最近 30 条, 末尾列关联待办
  hxaioa ctx topic <id> [--set-now 文字|-] [--set-story 文字|-] [--set-goal 文字|-] [--set-tag 分类|-] [--link url] [--close 结论]   改卡, 写 - 清掉该项
  hxaioa ctx topic <id> --edits | --revert <记录 id>   改卡记录 / 回退一项
  调度网关 Agent (令牌要有 dispatch 权限, 只能调颁发人自己网关里的):
  hxaioa ctx pool [--json]             人员池一处看清 (#1251): 在干活 (议题, 在做什么), 可复用 (已接入空闲, 派活直接改议题不接新人), 未接入可派, 额度用完或卡住; 每行 名字 | 议题 | 状态 | 额度, 末行下一个派活会选谁
  hxaioa ctx swap [--apply] [--json]   换人 (#998): 超时未回复或额度 / 投递异常的桥接 Agent 经切点 agent.dispatch.fail 选接手人, 给出收回原令牌与改派命令; --apply 收回原令牌
  hxaioa ctx bridges [--json]          桥接 Agent 监控 (#998): 每个一行 群 / 议题, 状态 (待确认 / 进行中 / 空闲 / 超时未回复 / 异常), 派活 #seq, 最后活动, 网关忙闲与额度; --json 给轮询
  hxaioa ctx receipts [--json]         回执监听观测 (#1209): 桥接回合落定时服务端已 @ 回起回合的人 (不用再挂 ctx sub 等); 每个桥接 Agent 一行: 谁在听, 回执数 / 落定回合, 省下的等待, 在线订阅; 近 3 天, 只在跑时取一次
  hxaioa ctx agents [--quota] [--pick] [--group 分组路径] [--platform 平台] [--full] [--flat]   按分组树列出可调度的网关 Agent (平台, 忙闲; --pick 改列排好的可派列表 (#1158, 已接入空闲有额度 > 已接入额度未知 > 未使用有额度 > 未使用额度未知, 忙与额度用完的不列, 名字不参与) 与统计; --quota 带额度 (最多等 20 秒, 慢了先出不带额度的列表并标未知), --group 只列一组连子组, 写名字或路径如 AIOA使用中/待命, --platform 只列这个平台 (如 hark), --full 只列额度满的, --flat 不画树每行带分组)
  hxaioa ctx agent rename <Agent> <新名字> | move <Agent> <分组> [--create]   改网关 Agent 的名字 / 分组 (网关侧栏同步)
  hxaioa ctx dispatch <auto|Agent|网关/agentId> --room <群> [--topic id] --name 业务职位-小名 [--readonly] [--cid 去重键] [--confirm 秒]   派活只走这条 (同 cid 只接一次, #998; auto 取 --pick 第一个, #1158; 它在同群已有空闲的桥接令牌时直接复用, 改到新议题, 不改名不接新人, #1251; 默认带工作区, 没工作区的老接入就地补上, 这里接不了工作区当场报错不接人, 只想让它只读看看加 --readonly, #1636): 否则先把它移到 AIOA使用中/<平台>/调度中 并改成 --name (#906, 移组失败不接), 再颁桥接令牌接进群 / 议题, 接入说明直送它本人; 接好后在群 / 议题里 @ 它派活, 回复回群 (#893); 无额度 / 网络 / 502 / --confirm 秒内没报到 (等报到走全局流 WS, #1044) 时自动重试或换空闲有额度的下一个 (先同组, 同组没有看别组; 402 / 429 额度用完不重试直接换, #1158), 打印 已换 X 原因, 最多 3 次, 都不成退出码 1 并写卡点 (#998)
  hxaioa ctx release <令牌id> room|revoke   让调度进议题的 Agent 回到群里待命, 或删除 (删除不看议题开没开, 群里待命的也能删)
  hxaioa ctx reconnect <令牌id|名字> | --stale [--json]   连不上工作区的取消接入并带工作区重新接 (议题开着, 群里待命, 在跑都行); --stale 把没带工作区的旧接入都重开
  hxaioa ctx ask <Agent|网关/agentId> <文字|-> [--project 对话id | --new [--title 标题]] [--wait 秒] [--cid 去重键]   只用于探活 / 问额度, 不用来派活 (派活用 ctx dispatch + 群里 @); 同一 cid 只发一次, --wait 等回复, 3 秒起翻倍退避封顶 30 秒取一次 (没等到退出码 2)
  hxaioa ctx reply <messageId> [--wait 秒]   按 messageId 取回复
  hxaioa ctx mcp                    以上包成 stdio MCP 服务 (工具 gateway_agents / gateway_agent_rename / gateway_agent_move / gateway_ask / gateway_reply)
  通用: --json 结构化输出, --profile 名字 多个令牌分开存, --max-chars n 每条正文截到 n 字 (默认全文)
  读副本 (#1409): listen / board / topics / bridges / read 默认先读 VPS 上 hxoad 的副本 (直连谁问一次存在本档), 不通当次回落 CF; --no-relay 或 HXAIOA_RELAY=0 全走 CF
  范围 Agent 读别的群: 加 --task <群> 说明为哪个群的任务, 只给读那个群的人都看得到的群 (--exec 里默认触发的群)`;

const num = (v) => (v === undefined ? undefined : Number.parseInt(String(v).replace(/^#/, ""), 10));
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const note = (s) => process.stderr.write(`${s}\n`);

function need(v, what) {
  if (v === undefined || v === "") throw new ApiError(0, `缺少${what}\n${USAGE}`);
  return v;
}

// 机器人交接只认显式 --mention; 令牌 id (ctx_xxx) 自动补成 ctx:ctx_xxx
function mentionsArg(list) {
  const all = [...new Set((list ?? []).flatMap((s) => String(s).split(/[,\s]+/)).filter(Boolean).map((m) => (m.startsWith(CTX_ID_PREFIX) ? CTX_MENTION + m : m)))];
  if (all.some((m) => m === CTX_MENTION)) throw new ApiError(0, "--mention 要写账号 id 或 ctx:<令牌 id>");
  return all;
}

function seqArg(v) {
  const n = num(need(v, " seq"));
  if (!Number.isInteger(n) || n <= 0) throw new ApiError(0, "seq 要是正整数");
  return n;
}

// 回帖回应的触发 (#330), 服务端按它接上机器人接力深度: --cause, 其次 --exec 里的 AIOA_CTX_SEQ, 再其次上一次 listen 交出的那条
function causeOf(p, v) {
  if (v.cause !== undefined) return seqArg(v.cause);
  const env = num(process.env.AIOA_CTX_SEQ);
  if (Number.isInteger(env) && env > 0) return env;
  return Number.isInteger(p.trigger) && p.trigger > 0 ? p.trigger : undefined;
}

// 发进哪个议题 (#830): --topic, 其次 --exec 里同群触发所在的议题 (AIOA_CTX_TOPIC); 都没有由服务端按 cause 定
function topicOf(v, room) {
  if (v.topic !== undefined) return seqArg(v.topic);
  const env = num(process.env.AIOA_CTX_TOPIC);
  return Number.isInteger(env) && env > 0 && process.env.AIOA_CTX_ROOM === room ? env : undefined;
}

// 去重键 (#332): 每次调用一个, call 的重试沿用同一个请求体; 脚本重跑要幂等就传同一个 --cid
function cidOf(v) {
  if (v.cid === undefined) return process.env.HXAIOA_CID || randomUUID();
  if (!v.cid || v.cid.length > CID_MAX) throw new ApiError(0, `--cid 要是 1 到 ${CID_MAX} 字`);
  return v.cid;
}

/** 当前配置档: 环境变量 AIOA_CTX_SERVER / AIOA_CTX_TOKEN 优先, 其次 ctx.json 里的 profile。 */
export function ctxProfile(v) {
  const name = v.profile || process.env.HXAIOA_CTX_PROFILE || "default";
  const p = loadCtx().profiles?.[name] ?? {};
  const s = progressOf(name, p);
  const server = (process.env.AIOA_CTX_SERVER || p.server || "").replace(/\/+$/, "");
  const envKey = process.env.AIOA_CTX_TOKEN;
  // 登录时存下的令牌 id (#1719): 环境变量换了令牌就不用, 免得 await 认错自己
  const cfg = { name, server, key: envKey || p.token || "", cursor: s.cursor, trigger: s.trigger, lost: !envKey && p.server !== undefined && p.token === undefined, ...(p.id && (!envKey || envKey === p.token) ? { id: p.id } : {}) };
  // VPS 读副本 (#1409): --no-relay 或 HXAIOA_RELAY=0 全走 CF; 直连谁第一次用到时才问
  if (v["no-relay"] || process.env.HXAIOA_RELAY === "0" || !cfg.server || !cfg.key) return cfg;
  const store = { load: () => progressOf(name).relay, save: (relay) => saveCtxState(name, { relay }) };
  return { ...cfg, relay: profileRelay(store, () => call(cfg, "GET", PATH_CTX_RELAY)) };
}

const PROGRESS = ["cursor", "trigger", "watchCursor", "relay"];

/** 本档进度 (#30999): 先读 ctx-state.json, 没有的字段回落 0.9.83 及以前存在 ctx.json 里的。 */
function progressOf(name, login = loadCtx().profiles?.[name] ?? {}) {
  const old = Object.fromEntries(PROGRESS.filter((k) => login[k] !== undefined).map((k) => [k, login[k]]));
  return { ...old, ...(loadCtxState().profiles?.[name] ?? {}) };
}

const saveProfile = saveCtxProfile;

/** 整档换新 (register): 登录字段进 ctx.json, 进度字段进 ctx-state.json; 清掉的进度两边都清, 免得回落到旧游标。 */
function saveSplit(name, patch) {
  const prog = Object.fromEntries(Object.entries(patch).filter(([k]) => PROGRESS.includes(k)));
  const login = Object.fromEntries(Object.entries(patch).filter(([k]) => !PROGRESS.includes(k)));
  saveProfile(name, { ...login, ...Object.fromEntries(Object.keys(prog).map((k) => [k, undefined])) });
  if (Object.keys(prog).length) saveCtxState(name, prog);
}

/**
 * 登录自检 (#30999): ctx.json 里本档还在, 令牌字段却没了 (不是 done 清成空串), 就是被别的进程整份写回冲掉的
 * (比如同一 HXAIOA_HOME 下还在跑 0.9.81 及以前的 CLI)。用本进程启动时读到的令牌写回, 别人换了新令牌就不动。
 */
function healLogin(p) {
  if (process.env.AIOA_CTX_TOKEN || !p.key) return;
  const cur = loadCtx().profiles?.[p.name] ?? {};
  if (cur.token !== undefined) return;
  saveProfile(p.name, { server: p.server, token: p.key, ...(p.id ? { id: p.id } : {}) });
  note(`自检 (#30999): ${ctxPath} 档 ${p.name} 的令牌被冲掉了, 已用本次启动时的令牌写回`);
}

function query(params) {
  const q = Object.entries(params).filter(([, x]) => x !== undefined && x !== "");
  return q.length ? `?${q.map(([k, x]) => `${k}=${enc(String(x))}`).join("&")}` : "";
}

function ready(p) {
  if (p.lost) throw new ApiError(0, `${ctxPath} 档 ${p.name} 还有服务地址却没有令牌, 像是被别的进程冲掉了 (#30999, 同一 HXAIOA_HOME 里别跑 0.9.81 及以前的 CLI): 用原令牌 hxaioa ctx login <服务地址> <hxc_令牌> 重登, 游标保留`);
  if (!p.server || !p.key) throw new ApiError(0, NOT_LOGGED);
  return p;
}

const json = (r) => out(JSON.stringify(r, null, 2));

/** text 格式响应体是纯文本, 游标在头里; json 格式原样解析。返回 { body, cursor, gap }。 */
async function get(p, v, path, params = {}, more = undefined) {
  ready(p);
  // 范围 Agent 读别的群要说明为哪个群的任务 (#723): --task, --exec 里默认触发的群
  const task = v.task ?? process.env.AIOA_CTX_ROOM;
  // 读到的每条默认全文 (#872); --max-chars n 才截; 调用方在 params 里给了 max_chars (含 undefined = 服务端默认) 就照它
  const maxChars = v["max-chars"] === undefined ? CTX_FULL_CHARS : num(v["max-chars"]);
  if (!Number.isInteger(maxChars) || maxChars < 0) throw new ApiError(0, "--max-chars 要是非负整数, 0 是全文");
  const url = `${PATH_CTX}${path}${query({ max_chars: maxChars, ...params, ...(task ? { task } : {}), format: v.json ? FORMAT_JSON : FORMAT_TEXT })}`;
  // 带 wait 的是长轮询, 超时按服务端挂起时长加余量
  const opt = { ...(params.wait === undefined ? {} : { timeoutMs: longPollTimeout(params.wait) }), ...(more ? { headers: more } : {}) };
  if (v.json) {
    const body = await call(p, "GET", url, undefined, opt);
    return { body, cursor: body.cursor, gap: !!body.gap };
  }
  const res = await call(p, "GET", url, undefined, { raw: true, ...opt });
  const c = num(res.headers.get(HEADER_CURSOR) ?? undefined);
  return { body: await res.text(), cursor: Number.isInteger(c) ? c : undefined, gap: !!res.headers.get(HEADER_GAP), room: res.headers.get(HEADER_ROOM) || undefined, idle: res.status === 204 };
}

function show(r, v) {
  if (v.json) return json(r.body);
  if (r.body) out(r.body);
}

function moreHint(r, v, room) {
  if (v.json || !r.cursor) return;
  note(`更早的已省略: hxaioa ctx read ${room} --around ${r.cursor} --before ${num(v.limit) ?? DEFAULT_PAGE}`);
}

function meLine(me) {
  const s = me.scope ?? {};
  const scope = `${s.kind ?? "?"} ${s.id ?? s.channel ?? ""}`.trim();
  const exp = me.expires ? new Date(me.expires).toLocaleString("zh-CN", { hour12: false }) : "?";
  return `${me.name} (${me.id}) 范围 ${scope} 权限 ${(me.perms ?? []).join(",")} 到期 ${exp} head #${me.head}`;
}

const stdinOr = (s) => (s === "-" ? readFileSync(0, "utf8") : s);
const clip = (x) => {
  const s = (typeof x === "string" ? x : JSON.stringify(x ?? "")).replace(/\s+/g, " ");
  return s.length > EDIT_CLIP ? `${s.slice(0, EDIT_CLIP)}…` : s || "(空)";
};

/** 列表一行, 顺序与过滤以服务端 (切点 topic.list.order) 为准; 末尾是参与者 (服务端读时现算, 没列全的写 +N) 与 "派给你" (议题里有消息 @ 了本令牌)。 */
function topicRow(t) {
  const names = (t.people ?? []).map((x) => x.name).join(", ");
  const who = names || t.peopleMore ? `  ${names}${t.peopleMore ? ` +${t.peopleMore}` : ""}` : "";
  return `#${t.id} [${TOPIC_STATUS_TEXT[t.status] ?? t.status}] ${t.title}  ${t.count} 条  ${ago(t.last)}${who}${t.mine ? " (派给你)" : ""}`;
}
const editRow = (e) => `#${e.id} ${new Date(e.at).toLocaleString("zh-CN", { hour12: false })} ${e.name} ${TOPIC_FIELD_TEXT[e.field] ?? e.field}: ${clip(e.before)} -> ${clip(e.after)}${e.reverted ? ` (回退 #${e.reverted})` : ""}`;

function linkOf(url) {
  if (!URL_RE.test(url)) throw new ApiError(0, "--link 要是 http(s) 链接");
  return { kind: TOPIC_KIND.find(([re]) => re.test(url))?.[1] ?? "url", url };
}

/** 改卡参数 -> TopicPatch; --link 要先读现有关联再追加 (PATCH 的 links 是整份替换)。 */
async function topicPatch(p, v, path) {
  const patch = {};
  for (const [flag, field] of [["set-now", "now"], ["set-story", "story"], ["set-goal", "goal"]]) if (v[flag] !== undefined) patch[field] = stdinOr(v[flag]);
  if (v["set-tag"] !== undefined) patch.tag = v["set-tag"] === "-" ? null : v["set-tag"];
  if (v.link !== undefined) {
    const link = linkOf(v.link);
    const cur = (await get(p, { ...v, json: true }, path, { limit: 1 })).body.topic?.links ?? [];
    patch.links = cur.some((l) => l.url === link.url) ? cur : [...cur, link];
  }
  return patch;
}

function savedText(id, r) {
  const fields = [...new Set((r.edits ?? []).map((e) => TOPIC_FIELD_TEXT[e.field] ?? e.field))];
  return fields.length ? `已更新议题 #${id}: ${fields.join(", ")}` : `议题 #${id} 没有变化`;
}

/** --seqs 1,2,3 (逗号或空白分隔, 可带 #) -> 正整数数组, 去重保序。 */
function seqsArg(v) {
  const list = String(v).split(/[,\s]+/).filter(Boolean);
  if (!list.length) throw new ApiError(0, "--seqs 要写至少一个 seq, 逗号分隔");
  return [...new Set(list.map(seqArg))];
}

/**
 * hxaioa ctx topic create <群> <标题...> (#893): 照服务端 TopicCreate 拼请求体 POST /ctx/topics;
 * 本地只拦群 / 标题必填与 seq 正整数, 开不开 (切点 agent.topic.write), 收哪些消息 (topic.anchor.collect) 与其余校验都在服务端, 错误原样透传。
 */
async function topicCreate(p, v, [room, ...words]) {
  need(room, "群");
  const title = need(words.join(" ").trim(), "标题");
  const body = { room, title, ...(v.tag ? { tag: v.tag } : {}) };
  if (v.goal !== undefined) body.goal = stdinOr(v.goal);
  if (v.link !== undefined) body.links = [linkOf(v.link)];
  if (v.anchor !== undefined) body.anchor = seqArg(v.anchor);
  if (v.quote !== undefined) body.quote = seqArg(v.quote);
  if (v.seqs !== undefined) body.seqs = seqsArg(v.seqs);
  const r = await call(ready(p), "POST", `${PATH_CTX}${PATH_TOPICS}`, body);
  if (v.json) return json(r);
  const t = r.topic ?? {};
  out(`已开议题 #${t.id}${t.tag ? ` [${t.tag}]` : ""}「${t.title ?? title}」(群 ${t.room ?? room}, 收进 ${t.collected?.length ?? 0} 条)`);
}

/** hxaioa ctx topic <id>: 不带改卡参数是读; 改卡, 结议题, 记录, 回退都交给服务端 (权限与留痕在那边)。 */
async function topic(p, v, [raw, ...rest]) {
  if (raw === "create") return topicCreate(p, v, rest);
  const id = seqArg(raw);
  const path = `${PATH_TOPICS}/${id}`;
  ready(p);
  if (v.revert !== undefined) {
    const r = await call(p, "POST", `${PATH_CTX}${path}/edits/${seqArg(v.revert)}/revert`, {});
    return v.json ? json(r) : out(savedText(id, r));
  }
  if (v.edits) {
    const r = (await get(p, { ...v, json: true }, `${path}/edits`)).body;
    if (v.json) return json(r);
    return out(r.edits?.length ? r.edits.map(editRow).join("\n") : `议题 #${id} 还没有改卡记录`);
  }
  const patch = await topicPatch(p, v, path);
  if (!Object.keys(patch).length && v.close === undefined) {
    const r = await get(p, v, path, { before: num(v.before), limit: num(v.limit) });
    show(r, v);
    if (!v.json && r.cursor) note(`更早的已省略: hxaioa ctx topic ${id} --before ${r.cursor}`);
    if (!v.json) await call(p, "GET", todosQuery(undefined, id)).then((x) => x?.todos?.length && out(todosText(x)), () => undefined); // 关联待办 (#2149): 旧服务端没有这个接口或没启用待办时不打
    return;
  }
  const done = [];
  if (Object.keys(patch).length) done.push(await call(p, "PATCH", `${PATH_CTX}${path}`, patch));
  if (v.close !== undefined) done.push(await call(p, "POST", `${PATH_CTX}${path}/close`, { conclusion: stdinOr(need(v.close, "结论")) }));
  if (v.json) return json(done.length === 1 ? done[0] : done);
  for (const r of done) out(r.conclusion ? `已结议题 #${id}, 结论卡 #${r.conclusion}` : savedText(id, r));
}

const SUB = {
  async login(p, v, [server, token]) {
    need(server, "服务地址");
    need(token, "令牌");
    // 登录验证直问 CF: 新令牌或新服务地址, 本档旧的副本主机不一定对得上
    const { relay: _relay, ...base } = p;
    const next = { ...base, server: server.replace(/\/+$/, ""), key: token };
    const me = await call(next, "GET", `${PATH_CTX}/me?relay=1`);
    // 新容器里用同一个 HXAIOA_HOME 重登同一把令牌 (#659): 令牌照用, 游标留在上次读到的位置, 离开期间的 @ 不丢
    const again = p.server === next.server && p.key === token && Number.isInteger(p.cursor);
    const cursor = again ? p.cursor : me.head;
    // relay=1 (#1923): 登录顺带回直连谁存进本档, 之后读不再单独问 /ctx/relay; 旧服务端不带照旧第一次读时问
    saveProfile(p.name, { server: next.server, token, id: me.id, name: me.name });
    saveCtxState(p.name, { cursor, ...(Array.isArray(me.relay?.hosts) ? { relay: { hosts: me.relay.hosts, ttlS: me.relay.ttlS, at: Date.now(), miss: {} } } : {}) });
    out(`${again ? "已登录过, 沿用" : "已登录"}外接令牌: ${meLine(me)}\n配置存在 ${ctxPath} (档 ${p.name}), 监听从 #${cursor} 之后开始${me.workspaces?.length ? await autoSelfcheck(call, { ...next, name: p.name }) : ""}`);
  },
  async me(p, v) {
    const me = await call(ready(p), "GET", `${PATH_CTX}/me`);
    if (v.json) return json(me);
    out(meLine(me));
  },
  async done(p, v) {
    const r = await call(ready(p), "DELETE", `${PATH_CTX}/me`);
    saveProfile(p.name, { token: "" });
    if (v.json) return json(r);
    out(`已结束: 令牌已吊销, 档 ${p.name} 的登录已清掉`);
  },
  rooms: async (p, v) => show(await get(p, v, "/rooms"), v),
  async read(p, v, [room]) {
    need(room, "群");
    const r = await get(p, v, "/messages", { room, anchor: v.around, before: num(v.before), after: num(v.after), limit: num(v.limit) });
    show(r, v);
    moreHint(r, v, room);
  },
  thread: async (p, v, [seq]) => show(await get(p, v, `/thread/${seqArg(seq)}`, { around: num(v.around) }), v),
  bundle: async (p, v, [seq]) => show(await get(p, v, `/bundle/${seqArg(seq)}`), v),
  async search(p, v, words) {
    const q = words.join(" ");
    const r = await get(p, v, "/search", { q, room: v.room, from: v.from, has: v.has, after: v.after, before: v.before, limit: num(v.limit) });
    show(r, v);
    if (!v.json && r.cursor) note(`结果太长, #${r.cursor} 及更早的已省略; 加 --before 时间 或 --room 缩小范围`);
  },
  async send(p, v, [room, text]) {
    need(room, "群");
    const files = v.file ?? [];
    const body = { room, text: text === "-" || (text === undefined && !files.length) ? readFileSync(0, "utf8") : (text ?? "") };
    if (v.reply) body.reply = seqArg(v.reply);
    const mentions = mentionsArg(v.mention);
    if (mentions.length) body.mentions = mentions;
    const cause = causeOf(p, v);
    if (cause) body.cause = cause;
    const topic = topicOf(v, room);
    if (topic) body.topic = topic;
    body.cid = cidOf(v);
    if (files.length) return sendFiles(ready(p), v, body, files);
    const r = await call(ready(p), "POST", `${PATH_CTX}/send`, body);
    if (v.json) return json({ ...r, cid: body.cid });
    out(`已发送 #${r.seq}${topic ? ` 到议题 #${topic}` : ""}${body.reply ? ` (引用 #${body.reply})` : ""}${mentions.length ? ` @ ${mentions.join(" ")}` : ""}${r.at?.length ? ` 正文认出 ${r.at.map((n) => `@${n}`).join(" ")}` : ""}${r.fixed?.length ? ` 已改写 ${r.fixed.map((n) => `#${n}→议题#${n}`).join(" ")}` : ""}${receipt({ ...r, cid: body.cid }, "发")}`);
  },
  async working(p, v) {
    const room = need(v.room, " --room 群");
    const r = await call(ready(p), "POST", PATH_CTX_WORKING, { room, on: !v.off });
    if (v.json) return json(r);
    out(v.off ? `已清除 ${room} 的 "处理中"` : `已在 ${room} 显示 "处理中", 约 ${r.ttl ?? "?"} 秒后自动消失, 要续就再跑一次`);
  },
  async topics(p, v, [room]) {
    need(room, "群");
    const r = await get(p, { ...v, json: true }, PATH_TOPICS, { room, all: v.all ? 1 : undefined });
    if (v.json) return json(r.body);
    const rows = (r.body.topics ?? []).map(topicRow);
    if (r.body.hidden) rows.push(`已结 ${r.body.hidden} 个, 加 --all 列出`);
    out(rows.length ? rows.join("\n") : "(本群还没有议题)");
  },
  topic,
  workspaces: async (p, v, args) => out(await workspaces(call, ready(p), v, args)),
  ...handoffSub(ready, saveSplit),
  ...kbSub(ready),
  // 接入人管子接入 (#1241): 列出 / 改名字, 范围, 权限
  grant: (p, v, args) => grant(ready(p), v, args),
  // 表情反应 (#999 片3): 贴 / 取消 / 看谁贴了
  react: (p, v, args) => react(call, ready(p), v, args, loadCtx().profiles?.[p.name]?.id),
  reactions: (p, v, args) => reactions(call, ready(p), v, args, loadCtx().profiles?.[p.name]?.id),
  // 投票 (#1033 片8): 发起 / 投 / 看结果
  vote: (p, v, args) => vote(call, ready(p), v, args, loadCtx().profiles?.[p.name]?.id),
  // 消息编辑 (#1033 片6): 只改自己发的
  edit: (p, v, args) => edit(call, ready(p), v, args, pathCtxEdit),
  // 群内消息置顶 (#1033 片7): 置顶 / 取消 / 列表
  pin: (p, v, args) => pin(call, ready(p), v, args, loadCtx().profiles?.[p.name]?.id),
  unpin: (p, v, args) => unpin(call, ready(p), v, args, loadCtx().profiles?.[p.name]?.id),
  pins: (p, v, args) => pins(call, ready(p), v, args, loadCtx().profiles?.[p.name]?.id),
  context: (p, v, args) => context(call, ready(p), v, args, p.name), // 共享上下文 (#2127): 装载并回执, --set 改群层
  board: (p, v, args) => board(call, ready(p), v, args), // 任务看板 (#1062): 读整块板, 写自己那组
  todos: (p, v, args) => todos(call, ready(p), v, args),
  // CF 计量 (#1106): 用量与 SQL 明细, 跑一次查一次
  cf: (p, v, args) => cf(call, ready(p), v, args),
  // 取群里的图片与文件 (#1047)
  file: (p, v, args) => file(call, ready(p), v, args),
  ...Object.fromEntries(Object.entries({ ...DISPATCH_SUB, ...BRIDGES_SUB, ...RECEIPTS_SUB, ...IDLE_SUB, ...SWAP_SUB, ...POOL_SUB, ...LEGACY_SUB }).map(([k, f]) => [k, (p, v, args) => f(ready(p), v, args)])),
  mcp: (p) => mcp(ready(p)),
  await: (p, v, args) => awaitReply(ready(p), v, args),
  sub: (p, v, args) => subscribe(ready(p), v, args),
  watch: (p, v) => streamWatch(p, v, { get, ready, saved: () => progressOf(p.name).watchCursor, save: (watchCursor) => saveCtxState(p.name, { watchCursor }) }),
  listen: (p, v) => listen(p, v, { get, ready, save: (cursor, trigger) => {
      saveCtxState(p.name, { cursor, ...(trigger ? { trigger } : {}) });
      healLogin(p);
    }, context: (room, stamp) => contextPrefix(ctxRoute(call, ready(p), room), room, p.name, stamp) }),
};

/** ctx 下的全部子命令名, 单测拿它对照 USAGE 与 docs/client/cli.md (漏写即红)。 */
export const CTX_COMMANDS = Object.keys(SUB);
export { USAGE as CTX_USAGE };
// 带文件发 (#1033 片3): 第 i 条的去重键是 cid#i, 重跑沿用同一个 cid 不会重复落库
async function sendFiles(cfg, v, body, files) {
  const upload = (f) => uploadFile(cfg, { create: PATH_CTX_FILES, commit: PATH_CTX_FILE_COMMIT }, { room: body.room }, f);
  const post = (text, file, i) => call(cfg, "POST", `${PATH_CTX}/send`, { ...body, text, cid: i ? `${body.cid}#${i}`.slice(-CID_MAX) : body.cid, ...(file ? { file } : {}) });
  const r = await sendWithFiles({ files, text: body.text.trim() ? body.text : "", upload, post });
  if (v.json) json(r);
  else for (const m of r.sent) out(`已发送 #${m.seq}${m.file ? ` 附件 ${m.file.name} (${m.file.mime})` : ""}${m.dup ? " (重发, 回原来那条)" : ""}${m.at?.length ? ` 正文认出 ${m.at.map((n) => `@${n}`).join(" ")}` : ""}`);
  return reportFailed(r.failed);
}

export async function ctx(v, [sub, ...args]) {
  if (!sub) return out(USAGE);
  if (!SUB[sub]) throw new ApiError(0, `未知子命令: ctx ${sub}。可能是 hxaioa 版本太旧, 先运行 hxaioa update 再试。\n${USAGE}`);
  return SUB[sub](ctxProfile(v), v, args);
}
