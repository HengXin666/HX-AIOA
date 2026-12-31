import type { DispatchFails } from "@hx-aioa/protocol";

// 派活没接成 (#1294) 的假数据: ?mock=dispatchfails 与 ?camock 共用; acc_2 / acc_4 是云 Agent 假页上的账号, 用来看账号行的拒接标记
const NOW = Date.now();
const MIN = 60_000;
export const FAILS_MOCK: DispatchFails = {
  now: NOW,
  counts: { policy_refused: 3, no_workspace: 1, no_quota: 2, no_auth: 0, timeout: 4 },
  rows: [
    { gateway: "abcd1234", agentId: "a2", accountId: "acc_2", name: "文档开发-白泽", kind: "policy_refused", count: 3, at: NOW - 8 * MIN, said: "抱歉, 我接不了外部派下来的活, 只听接入我的人在对话里说的需求", room: "g1", seq: 15620, topic: 17350 },
    { gateway: "abcd1234", agentId: "a4", accountId: "acc_4", name: "后端开发-青鸾", kind: "no_workspace", count: 1, at: NOW - 26 * MIN, said: "我不走工作区授权, 没开工作区之前不能改代码", room: "g1", seq: 15588 },
    { gateway: "abcd1234", agentId: "a5", name: "测试开发-玄龟", kind: "no_quota", count: 2, at: NOW - 70 * MIN, said: "它回复出错 (402 usage limit reached), 可以稍后再 @ 一次", room: "g2", seq: 9921 },
    { gateway: "abcd1234", agentId: "a6", name: "前端开发-朱雀", kind: "timeout", count: 4, at: NOW - 3 * 60 * MIN, said: "@ 后 5 分钟没开工 (网关收下了, 上游一直没开始), 换一位或请接入它的人看下网关", room: "g1", seq: 15400 },
  ],
};
