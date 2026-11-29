import { Emitter } from "./emitter";

// 别处往输入框里塞东西 (点头像 "@TA"): 输入框订阅, 插到光标处并记下要 @ 的 id
export type ComposeInsert = { channel: string; name: string; id: string };
export const composeBus = new Emitter<ComposeInsert>();
