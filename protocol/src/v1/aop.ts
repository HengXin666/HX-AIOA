// 内置切点登记表 (#578, 设计 docs/design/aop.md 第 3.1 节): 每个切点写明运行端, 主体账号 (subject 与取 uid 的 subjectAt), reach, 入参与结果契约, 默认 core: 切面
// 按域分在 aop-points-*.ts, 这里合并成唯一真源; 服务端由 server/src/aop/run.ts 的 aop.run 按它组链与合并, 插件在 aspects 里按同名切点挂切面
import { AOP_POINTS_ADVANCE } from "./aop-points-advance";
import { AOP_POINTS_AVATAR } from "./aop-points-avatar";
import { AOP_POINTS_CODEREVIEW } from "./aop-points-codereview";
import { AOP_POINTS_CONTEXT } from "./aop-points-context";
import { AOP_POINTS_CONVERGE } from "./aop-points-converge";
import { AOP_POINTS_CORE } from "./aop-points-core";
import { AOP_POINTS_FLOW } from "./aop-points-flow";
import { AOP_POINTS_GRANT } from "./aop-points-grant";
import { AOP_POINTS_LOCAL } from "./aop-points-local";
import { AOP_POINTS_MENTION } from "./aop-points-mention";
import { AOP_POINTS_MSG } from "./aop-points-msg";
import { AOP_POINTS_PROMPT } from "./aop-points-prompt";
import { AOP_POINTS_REGISTER } from "./aop-points-register";
import { AOP_POINTS_REVIEW } from "./aop-points-review";
import { AOP_POINTS_STORE } from "./aop-points-store";
import { AOP_POINTS_TOPIC } from "./aop-points-topic";
import { AOP_POINTS_THREAD } from "./aop-points-thread";
import { AOP_POINTS_UI } from "./aop-points-ui";
import type { AopPointDef } from "./aop-def";

export { AOP_OP_POINTS, aopOpDef, type AopOpPoint, type AopOpStage } from "./aop-points-op";
export type { AopField, AopFieldDef, AopMode, AopPointDef, AopReach, AopSubject, AopWrite } from "./aop-def";

export const AOP_POINTS = {
  ...AOP_POINTS_ADVANCE,
  ...AOP_POINTS_AVATAR,
  ...AOP_POINTS_CODEREVIEW,
  ...AOP_POINTS_CONTEXT,
  ...AOP_POINTS_CONVERGE,
  ...AOP_POINTS_CORE,
  ...AOP_POINTS_FLOW,
  ...AOP_POINTS_GRANT,
  ...AOP_POINTS_LOCAL,
  ...AOP_POINTS_MENTION,
  ...AOP_POINTS_MSG,
  ...AOP_POINTS_PROMPT,
  ...AOP_POINTS_REGISTER,
  ...AOP_POINTS_REVIEW,
  ...AOP_POINTS_STORE,
  ...AOP_POINTS_TOPIC,
  ...AOP_POINTS_THREAD,
  ...AOP_POINTS_UI,
} as const satisfies Record<string, AopPointDef>;
export type AopPointId = keyof typeof AOP_POINTS;
export const AOP_POINT_IDS = Object.keys(AOP_POINTS) as AopPointId[];
// 只在客户端跑的切点 (ui.theme.*) 不进服务端 GrantPoints, 服务端与登记表对键时只看其余的
type NotClient<K extends AopPointId> = (typeof AOP_POINTS)[K]["run"] extends "client" ? never : K;
export type AopServerPointId = { [K in AopPointId]: NotClient<K> }[AopPointId];
// 同步切点 (sync 为真, 不只在客户端): 服务端经 aop.runSync 调, 切面与 next 都同步返回
export type AopSyncPointId = { [K in AopServerPointId]: (typeof AOP_POINTS)[K]["sync"] extends true ? K : never }[AopServerPointId];
