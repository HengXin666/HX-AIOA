import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";

// 探针版本的判定 (#206), 纯函数: 主机墙 (host-model hostFace) 与一键更新 (probe-updates) 共用一份
export const isStale = (h: HostCard) => h.info.pv !== undefined && h.info.pv < PROBE_VERSION;
export const isLegacy = (h: HostCard) => h.info.pv === undefined && Object.keys(h.info).length > 0;
