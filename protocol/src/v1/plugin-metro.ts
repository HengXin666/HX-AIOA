// 地铁通勤 (深圳): 常用路线, 定时或手动开始一趟行程, 按位置推断在哪一站, 用同一条消息持续更新到站预估
export const METRO_PLUGIN = "hengxin666.metro";
export const METRO_VIEW = "hengxin666.metro.page";
export const METRO_PAGE_MOUNT = "hengxin666.metro.app";
export const METRO_GLANCE_VIEW = "hengxin666.metro.glance";
export const METRO_GLANCE_MOUNT = "hengxin666.metro.card";

export const PATH_METRO_PLAN = "/api/v1/metro/plan";
export const PATH_METRO_TRIP = "/api/v1/metro/trip";
export const PATH_METRO_POSITION = "/api/v1/metro/position";
// 命令与桌面快捷方式用 (#223): 按当前时刻与位置挑一条常用路线开始; 结束进行中的行程 (命令代理只走 POST)
export const PATH_METRO_TRIP_AUTO = "/api/v1/metro/trip/auto";
export const PATH_METRO_TRIP_STOP = "/api/v1/metro/trip/stop";
// 手机感知 (#223) 上报调的插件页动作
export const METRO_SENSE_CALL = "sense";

/** 运动状态: 由上报方 (手机的活动识别, Tasker, 快捷指令) 给, 没有就 unknown。 */
export const METRO_MOTIONS = ["still", "walk", "vehicle", "unknown"] as const;
export type MetroMotion = (typeof METRO_MOTIONS)[number];

/**
 * 一次位置上报 (POST PATH_METRO_POSITION)。全部可选: 只给运动状态或只给 "在地下" 也能推进判断。
 * lat / lon 用 GCJ-02 (国内手机定位默认), acc 米; pressure 百帕, 用来判断进站 (下到站厅气压升高)。
 */
export type MetroFix = {
  ts?: number;
  lat?: number;
  lon?: number;
  acc?: number;
  motion?: MetroMotion;
  underground?: boolean;
  pressure?: number;
};

/** 行程阶段: 等出发, 在起点站附近, 进站, 车上, 快到终点, 已到达。 */
export const METRO_PHASES = ["pending", "near_origin", "in_station", "riding", "near_dest", "arrived"] as const;
export type MetroPhase = (typeof METRO_PHASES)[number];

/** 开始行程 (POST PATH_METRO_TRIP): 给常用路线 id (dir: "ab" 去 B, "ba" 回 A, 不给按在哪头判断), 或直接给起终点站名。 */
export type MetroTripStart = { route?: string; dir?: "ab" | "ba"; from?: string; to?: string };

/** 到站数据的可信度: live 实时接口, schedule 时刻表, estimate 按发车间隔估。 */
export type MetroConfidence = "live" | "schedule" | "estimate";

export type MetroLeg = {
  line: string;
  lineName: string;
  from: string;
  to: string;
  toward: string;
  stops: number;
  board: number;
  alight: number;
  confidence: MetroConfidence;
};

export type MetroPlan = { from: string; to: string; depart: number; arrive: number; legs: MetroLeg[] };
