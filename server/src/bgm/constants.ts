export const API = "https://api.bgm.tv";
export const OAUTH_AUTHORIZE = "https://bgm.tv/oauth/authorize";
// 换令牌在主域 (不在 api 子域), 清单因此要放行 bgm.tv
export const OAUTH_TOKEN = "https://bgm.tv/oauth/access_token";
export const COVER_HOST = "lain.bgm.tv";
// bgm 要求带能找到作者的 User-Agent
export const USER_AGENT = "HengXin666/HX-AIOA (https://github.com/HengXin666/HX-AIOA)";
// 只做动画
export const SUBJECT_ANIME = 2;
export const MIN = 60_000;
export const TTL = { calendar: 360 * MIN, search: 30 * MIN, collections: 5 * MIN, detail: 24 * 60 * MIN } as const;
export const STATE_TTL = 10 * MIN;
export const PAGE_MAX = 30;
export const QUERY_MAX = 64;
// 到期前 1 天就续, 免得打开页面时撞上过期
export const REFRESH_AHEAD = 24 * 60 * MIN;
export const VIA_OAUTH = "oauth";
export const VIA_PAT = "pat";
// 章节收藏 (#927): 2 = 看过; 正片一页取完 (bgm 上限 1000)
export const EP_WATCHED = 2;
export const EP_MAX = 1000;
// 个人令牌页 (#1069): 登录 bgm.tv 后在这里创建 Access Token, 复制回来连接
export const TOKEN_PAGE = "https://next.bgm.tv/demo/access-token";
// 主界面的动作名, view / guide / home 共用
export const PAGE_CALL = { oauth: "oauth", back: "back", pat: "pat", repat: "repat", unlink: "unlink", retry: "retry", next: "next", sync: "sync" } as const;
// 写成功后推的 pdata 集合名: 界面 refresh.data 收到就重取, 不轮询
export const BGM_COLL = "bgm";
export const LIVE = { data: true } as const;

// 共享 (#1192): 片单 (我的收藏) 只读共享, 资源只有一个; 成员只看所有者已取到的缓存, 不替他出网
export const BGM_SHARE_SHELF = "shelf";
export const BGM_SHARE_TITLE = "片单";
// 番剧记录的主色 (#2204, Heng_Xin 2026-12-28 "主色先按图例的博客粉做"): 只换这个插件界面里的强调色
export const BGM_ACCENT = "#ff88ff";

// 写回队列: 写请求在后台跑, 超时放宽 (实测 bgm 写接口处理 0.7 到 17 秒); 失败按 15 秒起翻倍退避, 最长 6 小时, 试满 12 次标失败
export const WRITE_TIMEOUT_MS = 25_000;
export const WB_BASE_MS = 15_000;
export const WB_MAX_MS = 6 * 60 * MIN;
export const WB_MAX_TRIES = 12;
// 刚点下的那次在后台写, 这么久还没落定 (实例被回收) 才由闹钟或 cron 接手
export const WB_INFLIGHT_MS = MIN;
// 已同步的在待写回列表里留这么久, 之后清掉
export const WB_SHOW_MS = 10 * MIN;
// 一次闹钟或 cron 最多重写几条, 剩下的下一次
export const WB_BATCH = 20;
export const WB_TIMER = "bgm.wb";
