import type { VcsChecks, VcsPrFile, VcsPrMeta, VcsPrThread } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";

// 代码托管读 PR 的切点 (契约登记在协议 AOP_POINTS, #2273): core 读不到, 代码托管授权插件 (如 hengxin666.gh) 一层以 uid 的授权读
export type VcsReadPoints = {
  "vcs.pr.read": { in: { uid: string; repo: string; number: number; base?: string; head: string }; out: { meta: VcsPrMeta | null; files: VcsPrFile[]; truncated: boolean } };
  "vcs.pr.file.read": { in: { uid: string; repo: string; ref: string; path: string }; out: { text?: string } };
  "vcs.pr.threads.read": { in: { uid: string; repo: string; number: number }; out: { threads: VcsPrThread[] } };
  "vcs.checks.read": { in: { uid: string; repo: string; sha: string }; out: { checks: VcsChecks } };
};
type In<P extends keyof VcsReadPoints> = VcsReadPoints[P]["in"];

/** 切点 vcs.pr.read: core 没有授权可用, 回空。 */
export const prRead = (core: Core, x: In<"vcs.pr.read">) => aop.run(core, "vcs.pr.read", x, async () => ({ meta: null, files: [], truncated: false }));

/** 切点 vcs.pr.file.read: core 读不到, 不给 text。 */
export const prFileRead = (core: Core, x: In<"vcs.pr.file.read">) => aop.run(core, "vcs.pr.file.read", x, async () => ({}));

/** 切点 vcs.pr.threads.read: core 读不到, 没有讨论串。 */
export const prThreads = (core: Core, x: In<"vcs.pr.threads.read">) => aop.run(core, "vcs.pr.threads.read", x, async () => ({ threads: [] as VcsPrThread[] }));

/** 切点 vcs.checks.read (#2422): core 读不到, 回 unknown (按没跑完算, 不写完成)。 */
export const checksRead = (core: Core, x: In<"vcs.checks.read">) => aop.run(core, "vcs.checks.read", x, async () => ({ checks: "unknown" as VcsChecks }));
