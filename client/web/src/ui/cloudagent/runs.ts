import type { CloudRunStatus } from "@hx-aioa/protocol";
import type { Tone } from "./util";

// 一条发送的完成情况 (由云端回调写回) 怎么显示
export const RUN_TEXT: Record<CloudRunStatus, string> = { running: "回复中", done: "已回复", error: "出错", interrupted: "被中断", timeout: "超时 · 可换人重试" };
export const RUN_TONE: Record<CloudRunStatus, Tone> = { running: "info", done: "success", error: "destructive", interrupted: "warning", timeout: "warning" };
