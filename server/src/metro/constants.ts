export const SEC = 1_000;
export const MIN_MS = 60_000;
export const MIN_SEC = 60;
export const DAY_MS = 86_400_000;
// 深圳全年东八区, 不用夏令时
export const TZ_MIN = 480;

// 时刻表没给发车间隔时的缺省 (秒)
export const DEFAULT_PEAK_SEC = 4 * MIN_SEC;
export const DEFAULT_OFFPEAK_SEC = 8 * MIN_SEC;
// 工作日高峰 (当地分钟): 7:00-9:30, 17:00-19:30
export const PEAKS: [number, number][] = [
  [420, 570],
  [1020, 1170],
];

// 位置判断: 离车站多近算 "在站附近" (米), 定位误差最多计入多少
export const NEAR_M = 250;
export const MAX_ACC_M = 150;
// 定位精度差于这个 (米) 当作信号丢了 (地下)
export const LOST_ACC_M = 150;
// 下到站厅气压大约升高 0.5 百帕 (约 4 米)
export const PRESSURE_DROP_HPA = 0.5;
// 在起点附近停留这么久当作已进站 (秒)
export const DWELL_IN_SEC = 120;
// 进站后超过 等车 + 这么久没定位, 当作已上车 (秒)
export const BOARD_GRACE_SEC = 60;
// 近期位置多久内有效 (判断在 A 还是在 B)
export const FIX_FRESH_MS = 15 * MIN_MS;

// 同一趟行程的消息最快多久更新一次; 行程最长多久自动结束
export const NOTICE_GAP_MS = MIN_MS;
export const TRIP_MAX_MS = 3 * 3_600_000;
// 快到终点提前多久提醒 (毫秒)
export const ARRIVE_AHEAD_MS = 2 * MIN_MS;

export const TIMER = "metro";
export const TIMER_SCHED = `${TIMER}:sched:`;
export const TIMER_TICK = `${TIMER}:tick:`;
export const NOTICE_KEY = "trip";
// 行程或路线变了推 pdata_sync 用的集合名 (不落 pdata 表, 只让开着的界面经 refresh.data 重取, #1189)
export const METRO_COLL = "trip";

export const MAX_ROUTES = 20;
// 手机感知 (#223): 每个常用路线的起终点站各一个围栏 (米); 定时出发前后多久内算 "这一班"
export const SENSE_R_M = 300;
export const AUTO_WINDOW_MS = 90 * MIN_MS;
// 出发前列几班; 出发前 (还没进站也没点 "已上车") 最多挂多久就自动结束
export const OPTIONS = 3;
export const PENDING_MAX_MS = 90 * MIN_MS;
// 判断在哪头 (#223 之后): 上一趟停在哪站, 或较旧的定位, 多久内还算数; 定时出发过后多久起默认是回程
export const END_FRESH_MS = 14 * 3_600_000;
export const BACK_AFTER_MIN = 4 * 60;
// 步行到站最多填多少分钟
export const MAX_WALK_MIN = 120;
export const WORKDAYS = "12345";
export const SETTING_PROVIDER = "hengxin666.metro.provider";
export const PROVIDER_TIMETABLE = "timetable";

// 共享 (#1192): 实时行程只读共享给家人朋友, 资源只有一个 (live); 行程变了推给成员
export const METRO_SHARE_TRIP = "trip";
export const METRO_SHARE_LIVE = "live";
export const METRO_SHARE_TITLE = "实时行程";

// 地铁页按钮的动作; 手机感知上报另走协议的 METRO_SENSE_CALL
export const METRO_CALL = { add: "add", toggle: "toggle", remove: "remove", stop: "stop", walk: "walk", board: "board", start: "start" } as const;
