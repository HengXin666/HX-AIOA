// bgm.tv 番剧记录 (#910): OAuth 授权为主, PAT 兜底; 第一版只读动画 (每日放送, 搜索, 我的收藏)
export const BGM_PLUGIN = "hengxin666.bgm";
// 主界面 (#917): 插件空间面板里的番剧记录
export const BGM_VIEW = "hengxin666.bgm.page";

export const PATH_BGM_STATUS = "/api/v1/bgm/status";
// 授权: start 发一次性 state 并给出跳转地址; bgm 跳回客户端回调页后, 客户端把 code 与 state 交给 callback
export const PATH_BGM_OAUTH_START = "/api/v1/bgm/oauth/start";
export const PATH_BGM_OAUTH_CALLBACK = "/api/v1/bgm/oauth/callback";
// PAT 兜底: PUT 写入 (服务端先验证), DELETE 断开 (OAuth 与 PAT 都清)
export const PATH_BGM_TOKEN = "/api/v1/bgm/token";
export const PATH_BGM_CALENDAR = "/api/v1/bgm/calendar";
export const PATH_BGM_SEARCH = "/api/v1/bgm/search";
export const PATH_BGM_COLLECTIONS = "/api/v1/bgm/collections";
// 进度写入 (#927): POST { subject, ep } 把这部番记到看完第 ep 集; 先记本地待写再写回 bgm, 失败留着, 再 POST { subject } (不带 ep) 重试
export const PATH_BGM_PROGRESS = "/api/v1/bgm/progress";
// 插件自带前端的数据接口 (#2624): 详情一次给全, 改收藏状态, 看到第几集 (0 清空), 今日更新
export const PATH_BGM_SUBJECT = "/api/v1/bgm/subject/{id}";
export const PATH_BGM_COLLECT = "/api/v1/bgm/collect";
export const PATH_BGM_EPISODES = "/api/v1/bgm/episodes";
export const PATH_BGM_TODAY = "/api/v1/bgm/today";

export const BGM_CODE_UNAVAILABLE = "bgm_unavailable";
export const BGM_CODE_UNLINKED = "bgm_unlinked";
export const BGM_CODE_OAUTH_OFF = "bgm_oauth_off";
export const BGM_CODE_BAD_STATE = "bgm_bad_state";
export const BGM_CODE_BAD_TOKEN = "bgm_bad_token";

/** 连接状态: 永不带令牌本身, 界面只能显示 "已连接 (方式, 用户名, 到期)"。 */
export type BgmStatus = {
  linked: boolean;
  via?: "oauth" | "pat";
  user?: string;
  expiresAt?: number;
  /** 服务端配了 OAuth 应用, 界面才给 "跳转授权" 按钮, 否则只给 PAT 输入。 */
  oauth: boolean;
};

/** 条目 (只动画); cover 只会是 lain.bgm.tv 的 https 地址; eps 是总集数 (bgm 给了才有)。 */
/** tags (#2204): bgm 上这部番最热的几个公共标签名 (至多 BGM_SUBJECT_TAGS 个)。 */
export type BgmSubject = { id: number; name: string; nameCn: string; cover?: string; date?: string; score?: number; eps?: number; tags?: string[] };
export const BGM_SUBJECT_TAGS = 3;
/** 每日放送的一天: weekday 1 周一 .. 7 周日。 */
export type BgmDay = { weekday: number; items: BgmSubject[] };
/** 收藏类型: 1 想看, 2 看过, 3 在看, 4 搁置, 5 抛弃。 */
export const BGM_COLLECTION_TYPES = [1, 2, 3, 4, 5] as const;
export type BgmCollectionType = (typeof BGM_COLLECTION_TYPES)[number];
/** tags (#2204): 我给这部番打的标签, 没打不写。 */
export type BgmCollection = { subject: BgmSubject; type: BgmCollectionType; ep: number; rate: number; updatedAt: string; tags?: string[] };
export type BgmPage<T> = { total: number; items: T[] };
/** 详情 (#939): 条目加简介, 排名与评分人数。 */
export type BgmSubjectDetail = BgmSubject & { summary: string; rank?: number; votes?: number };
/** 我对一部番的收藏: 状态与看到第几集; 没收藏是 null。 */
/** rate 0 是没打分; comment 是短评 (吐槽); tags 是我给这部番的标签 (#947)。 */
export type BgmMine = { type: BgmCollectionType; ep: number; rate: number; comment: string; tags: string[]; private?: boolean } | null;
/** 角色与声优 (#960): main 是主角; img 是角色头像; cv 是声优名 (没有是空数组); cvId 是第一位声优的人物 id (#967 点开进声优页)。 */
export type BgmCast = { id: number; name: string; main: boolean; img?: string; cv: string[]; cvId?: number };
/** 我的评价 (#947): 写回 bgm 收藏的评分, 短评, 标签。 */
/** private (#2204): 仅自己可见; 不写就不改 bgm 上原来的设置。 */
export type BgmReview = { rate: number; comment: string; tags: string[]; private?: boolean };
/** 评价的上限: 评分 0 到 10 (0 不打分), 短评字数, 标签个数与每个的字数。 */
export const BGM_REVIEW_LIMIT = { rate: 10, comment: 200, tags: 10, tag: 20 } as const;
/** 收藏状态的中文名, 两端与界面同一张表。 */
export const BGM_COLLECTION_LABEL: Record<BgmCollectionType, string> = { 1: "想看", 2: "看过", 3: "在看", 4: "搁置", 5: "抛弃" };

/** 进度写入的回包: synced 为 false 表示 bgm 这次没写上, 本地待写留着 (error 说明原因), 界面先显示 ep。 */
export type BgmProgress = { subject: number; ep: number; synced: boolean; error?: string };

/** 一集正片 (#2624): ep 是第几集 (正片里从 1 数, 与 POST episodes 的 upto 同一把尺), sort 是 bgm 的集号; aired 是东八区今天已放送 (没写放送日也算)。 */
export type BgmEpisode = { ep: number; sort: number; name: string; nameCn: string; airdate?: string; done: boolean; aired: boolean };
/** 详情一次给全 (#2624): 条目, 我的收藏 (本地待写叠上), 正片章节 (没连接是空数组)。 */
export type BgmSubjectFull = { subject: BgmSubjectDetail; mine: BgmMine; episodes: BgmEpisode[] };

/** 只读接口统一回包: at 是数据取自 bgm 的时间; stale 为 true 表示 bgm 这次没取到, 给的是旧数据, error 说明原因。 */
export type BgmReply<T> = { data: T; at: number; stale?: true; error?: string };
