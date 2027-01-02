import { CODE_SCHEMA_NEWER } from "@hx-aioa/protocol";
import { fail } from "../http";
import { HUB_METHODS } from "../sql-meter-hub";
import { ERR_SCHEMA_NEWER } from "./constants";
import type { UpgradeGuard } from "./guard";

type Fn = (...args: unknown[]) => unknown;
type Hosted = { core?: { upgrade?: UpgradeGuard } };

// 只读时照常放行的入口: 收尾连接与读计量不写业务数据
const PASS = new Set(["webSocketClose", "webSocketError", "meterReport"]);
const READ_METHODS = new Set(["GET", "HEAD"]);

/** 只读时这个入口怎么处理: 放行, 503, 静默丢掉 (帧与闹钟), 或抛错 (RPC 调用方记日志) */
export function readOnlyVerdict(name: string, args: unknown[]): "pass" | "refuse" | "drop" | "throw" {
  if (PASS.has(name)) return "pass";
  if (name === "fetch") return READ_METHODS.has((args[0] as Request).method) ? "pass" : "refuse";
  if (name === "webSocketMessage" || name === "alarm") return "drop";
  return "throw";
}

/** 给 Hub 的入口套数据版本闸门 (#2460): 数据比代码新时只读, 写请求 503 schema_newer, 不让旧代码写新数据 */
export function guardHub(cls: { prototype: object }, methods: string[] = HUB_METHODS): void {
  const proto = cls.prototype as Record<string, Fn>;
  for (const name of methods) {
    const orig = proto[name];
    if (typeof orig !== "function") continue;
    proto[name] = function (this: Hosted, ...args: unknown[]) {
      if (!this.core?.upgrade?.readOnly) return orig.apply(this, args);
      switch (readOnlyVerdict(name, args)) {
        case "pass":
          return orig.apply(this, args);
        case "refuse":
          return Promise.resolve(fail(503, ERR_SCHEMA_NEWER, CODE_SCHEMA_NEWER));
        case "drop":
          return Promise.resolve();
        case "throw":
          return Promise.reject(new Error(ERR_SCHEMA_NEWER));
      }
    };
  }
}
