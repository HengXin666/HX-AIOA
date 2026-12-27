import { Emitter } from "./emitter";

// 别处往输入框里塞东西 (点头像 "@TA"): 输入框订阅, 插到光标处并记下要 @ 的 id;
// pick (#25810 出错面板 "换一位"): 只在光标处放一个 "@" 并弹出候选, 由人选接手的那位
export type ComposeInsert = { channel: string; name: string; id: string; pick?: undefined } | { channel: string; pick: true };
export const composeBus = new Emitter<ComposeInsert>();
