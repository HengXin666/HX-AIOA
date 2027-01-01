import { API_V1 } from "./constants";
import type { AgentPlanState } from "./agent-plan";
import type { AvatarShown, CHAT_SYNC_AVATARS } from "./avatar";
import type { AgentTrigger, SkillReport } from "./agent-skill";
import type { CloudProduct, CtxGrantTarget } from "./ctx";
import type { Envelope } from "./event";
import type { RepoRef } from "./repo";
import type { FeedTag } from "./feed-tags";
import type { ChatView } from "./mail";
import type { RoomMember, RoomRole } from "./room";
import type { NotifyMode } from "./projects";

// 群资料: 群的 channel 是服务端分配的数字 id (#201), 永久不变, 群名只是 title; 内置会话 (系统, 邮件, 备忘, 插件, 单聊) 用固定 id
export const GROUP_ID_RE = /^[1-9]\d{0,14}$/;
export const isGroupId = (channel: string): boolean => GROUP_ID_RE.test(channel);
// 新建群 (POST /api/v1/chats): 只给群名, 服务端分配 id
export type ChatCreate = { title: string };
export type DigestKind = "daily" | "weekly";
export type ChatMeta = {
  channel: string;
  title?: string;
  avatar?: string;
  pinned?: boolean;
  // 我对本群的提醒 (#259), 没设不写
  notify?: NotifyMode;
  read?: number;
  digest?: DigestKind;
  agents?: ChatAgent[];
  // 多人群: 我在群里的身份与成员数; 只有自己的群没有这两项
  role?: RoomRole;
  members?: number;
  // 清空聊天记录时的位置: 该群 seq <= cleared 的消息客户端一并删掉
  cleared?: number;
  // 展示方式, 不写为聊天; 邮件群为 mail
  view?: ChatView;
  // 信息流标签表与版本 (见 feed-tags.ts); 不写用默认四类, rev 0
  feedTags?: FeedTag[];
  feedRev?: number;
  // 群主 / 管理员关掉 "正在监听" 与 "正在输入" 提示 (省额度); 不写为开
  hideListening?: boolean;
  hideTyping?: boolean;
  // 群主关掉外接令牌 (#266): false 时该群对所有外接令牌不可见, 不可发
  ctx?: boolean;
  // 群主关掉 "范围 Agent 读本群" (#723): false 时别的群发起的任务与私下任务都读不到本群, 在本群 @ 它照常
  scopeRead?: boolean;
  // 群被删除的时间: 只留这一行墓碑让各端删本地记录并隐藏; 之后再有消息进来群会重新出现
  deleted?: number;
  // 群公告 (#133), 群主与管理员可改
  notice?: string;
  // 群关联的 Git 项目 (#830): 群里所有议题共用的整体上下文, 触发包头部带上
  repo?: string;
  // 继承的 Git 仓库 (#845): 服务端经切点 repo.inherit (映射的 hxoa 工作区) 算出落库, 只读; 生效值用 repo.ts 的 chatRepo
  repoInherit?: RepoRef;
  // 单聊 (#133): kind 为 dm, peer 为对方账号 id (按看的人算)
  kind?: "dm";
  peer?: string;
  // 曾用作 channel 的群名 (#201 迁移前的旧 id 与按名字推送自动建群时的名字): 按这些名字推送, 调接口都还会进这个群
  aliases?: string[];
  // 群资料改动时间; 已读与 Agent 活跃不改它
  updated: number;
  // 服务端未读基线 (#529, 按收到的人算, 只在 GET /chats 里带, chat_sync 不带): read 之后群流里别人发的未撤回消息条数, 最多数到 UNREAD_COUNT_MAX, 0 不写;
  // mention: 这些未读里有 @我 或 @所有人; unreadAt: 第一条未读的 seq, 只在 unread 是准数 (不到上限) 时带。端上以它为基线, 之后按 ev 帧增量, 读了归零
  unread?: number;
  mention?: true;
  unreadAt?: number;
};
// GET /chats 的响应 (#529): head 是算未读基线那一刻的最新 seq, 端上只把 seq 更大的 ev 加到基线上
export type ChatList = { chats: ChatMeta[]; head?: number };
// 群消息一页 (升序); 带 unreadAfter 时 unreadBefore = 已读位置之后, 这一页之前, 别人发的未撤回消息条数, 最多数到 UNREAD_COUNT_MAX
export type ChatPage = { messages: Envelope[]; head: number; unreadBefore?: number };
export const UNREAD_COUNT_MAX = 1000;
// 定时巡群的云 Agent (#534): 一个来源 + 一把 key; 主人只定名字和可读的群, 指令由服务端下发
// joined 为最近一次报到时间, pending 表示指令变了但它还没重新报到; brief 只是旧数据
export type ChatAgent = {
  keyId: string;
  sourceId: string;
  name: string;
  reads: string[];
  created: number;
  rotated?: number;
  joined?: number;
  pending?: boolean;
  brief?: string;
  // 由插件安装创建时为插件 id, 专属指令里会带上插件的提示词
  plugin?: string;
  // 最近一次用这把 key 拉消息 / 发消息 / 拉指令的时间, 最多每 10 分钟记一次
  active?: number;
  // 最近一次报到的指令版本与客户端 (如 "hxaioa 0.2.0", 直接调接口为 "接口")
  version?: string;
  client?: string;
  // 已在群里发过 "指令已更新" 通知的版本, 同一版本只通知一次
  notified?: string;
  // 以下为 skill 版 Agent (agent-skill.ts): 处理游标 (seq 不大于它的人发消息都处理过) 与游标之后零散已处理的 seq
  handled?: number;
  handledSet?: number[];
  // 最近上报的已装版本 (X-Aioa-Skill), 只在变化时写
  skills?: SkillReport;
  // 接入版本: 插件 skill 升大号时加 1, Agent 下次 hxaioa update 时一并记上; 拨大更新自动执行开关不再改它 (#166)
  setup?: number;
  autoMajor?: boolean;
  // 推送里的信息流是否显示成卡片 (#710, 同令牌的 feed): 没存按开, 显式 false 才按原文
  feed?: boolean;
  trigger?: AgentTrigger;
  lastRun?: number;
  // 自适应定时 (#161): 上次重算与之后的触发次数, 每轮开始时与 lastRun 一起写
  plan?: AgentPlanState;
  // 已在群里提醒过的大版本缺失, 形如 "hengxin666.todo@2:new" 或 ":remind"
  warned?: string[];
  // 接法 (#168): 不写为完整接入; push 为仅推送 (宿主不允许被外部系统驱动时, 用它自己的定时跑任务, 只往群里推结果)
  mode?: AgentMode;
  // 接入时主人写的每轮任务, 网页指引按它现算 (#534)
  task?: string;
  // 接入时主人点的云 Agent 产品 (#571), 网页指引写上产品名
  product?: CloudProduct;
  // 接入时选的网关账号 (#693): 服务端把整段接入语直送到这里, projectId 是送到的对话
  target?: CtxGrantTarget;
  // 接入语经网关送到的时间, 与网页指引第一次被读取的时间; 接入进度第 2, 4 步的依据
  delivered?: number;
  opened?: number;
};
export type AgentMode = "full" | "push";
export const AGENT_MODES: readonly AgentMode[] = ["full", "push"];
// 接入时可带任务; 任务存进 ChatAgent.task, 定时由 skill 自适应, 不再存 (#585)
export type AgentJob = { task?: string };
// digest 给 null 是改回普通群
export type ChatPatch = Partial<Pick<ChatMeta, "title" | "avatar" | "pinned" | "read" | "hideListening" | "hideTyping" | "ctx" | "scopeRead" | "view" | "feedTags" | "notice" | "repo">> & { digest?: DigestKind | null };
export type AgentRequest = { name: string; reads?: string[]; mode?: AgentMode } & AgentJob;
export const AGENT_ACTIVE_STEP_MS = 120_000;
export const MAX_AGENT_TASK = 2000;
export type AgentAck = { version: string };
// 收藏按账号存, 按引用: ev 是原消息的当前版本; gone 表示原消息已撤回 / 删除 / 清空, ev 只剩收藏时的摘要
export type Favorite = { seq: number; saved: number; ev: Envelope; gone?: boolean };
// 接入 / 重新接入结果, 只给这一次: prompt 是一句话接入 (网页指引地址里带密钥), key 另给一份方便单独复制
// delivered: 选了网关账号, 服务端已把整段接入语送到 (#693), 不用复制
export type OnboardResult = { agent: ChatAgent; prompt: string; key: string; delivered?: boolean };
export type ChatMessages = { messages: Envelope[]; head: number };
export type ChatCleared = { deleted: number; cleared: number };
// 资料 / 收藏变化时广播, 客户端据此增量拉取
// topic=chats 带 chat 时为收帧人视图下的整份群资料, 客户端直接替换不必重拉; 只发给群成员与主人
// topic=faces (#468): 有人换了账号头像, faces 为 uid -> 新头像 id (空串是去掉了), 发给同群的人与主人, 端上更新记下的头像
export const CHAT_SYNC_FACES = "faces";
// roster: 群成员增量 (@ 名单本地缓存, #1295): put 新增或改了的成员, del 移出的账号 id; 端上按它增删改本地完整名单, 不带时照旧
export type RosterDelta = { put?: RoomMember[]; del?: string[] };
// bots: 在读名单变了但群资料没变 (如外接 Agent 改名换头像), 端上重读 GET ctx
export type ChatSyncFrame = { t: "chat_sync"; topic: "chats" | "favorites" | "todos" | "senders" | typeof CHAT_SYNC_FACES | typeof CHAT_SYNC_AVATARS; channel?: string; chat?: ChatMeta; faces?: Record<string, string>; roster?: RosterDelta; bots?: true };
/**
 * 系统发送者登记 (#123 #128): 服务端自己发消息用的来源 (system, system:*, 终端) 第一次发言时自动登记。
 * name 是发送时的默认名, alias 是主人改的名 (新消息按它发, 客户端旧消息也按它显示), avatar 是主人设的头像 id。
 */
// agent: 现有云 Agent 的来源; gone: 已移出的 Agent (行留着保住头像, 旧消息照样显示, 设置页不再列出) (#139)
// shown (#2123): 服务端经 avatar.resolve 算好的头像, 新版两端只画它; avatar 是老字段照旧下发
export type SenderMeta = { sid: string; name: string; icon?: string; alias?: string; avatar?: string; first: number; last: number; updated: number; agent?: boolean; gone?: boolean; shown?: AvatarShown };
export type SenderPatch = { alias?: string | null; avatar?: string | null };
export const PATH_SENDERS = `${API_V1}/senders`;
export const PATH_SENDER = `${API_V1}/senders/{sid}`;
// 没带群的系统消息进这个群 (原先按发送者名字归成 "系统" 组, 和发送者重名)
export const SYSTEM_CHANNEL = "system";
export const SYSTEM_CHANNEL_TITLE = "系统通知";

export const DIGEST_KINDS = ["daily", "weekly"] as const;
export const MAX_BRIEF_LENGTH = 8000;
export const MAX_AVATAR_BYTES = 64 * 1024;
// 动图头像 (#2129) 单独上限: 方形 256 的几十帧 GIF 放不进 64KB; 裁剪端先降边长再隔帧压到这以内
export const MAX_AVATAR_GIF_BYTES = 512 * 1024;
export const AVATAR_EDGE = 256;
export const MAX_CHAT_AGENTS = 8;
export const MAX_AGENT_READS = 32;

export const PATH_CHATS = `${API_V1}/chats`;
export const PATH_CHAT = `${API_V1}/chats/{channel}`;
export const PATH_CHAT_MESSAGES = `${API_V1}/chats/{channel}/messages`;
export const PATH_CHAT_AGENTS = `${API_V1}/chats/{channel}/agents`;
export const PATH_CHAT_AGENT = `${API_V1}/chats/{channel}/agents/{keyId}`;
export const PATH_CHAT_AGENT_ROTATE = `${API_V1}/chats/{channel}/agents/{keyId}/rotate`;
export const PATH_CHAT_AGENT_PROMPT = `${API_V1}/chats/{channel}/agents/{keyId}/prompt`;
// 定时巡群的云 Agent用自己的 key 拉取接入指令与报到
export const PATH_AGENT_GUIDE = `${API_V1}/chat-agent/guide`;
export const PATH_AGENT_GUIDE_ACK = `${API_V1}/chat-agent/ack`;
export const HEADER_GUIDE_VERSION = "X-Aioa-Guide-Version";
export const PATH_FAVORITES = `${API_V1}/favorites`;
export const PATH_FAVORITE = `${API_V1}/favorites/{seq}`;
export const PATH_AVATARS = `${API_V1}/avatars`;
export const PATH_AVATAR = `${API_V1}/avatars/{id}`;
export const PATH_EVENT_BY_SEQ = `${API_V1}/events/seq/{seq}`;
