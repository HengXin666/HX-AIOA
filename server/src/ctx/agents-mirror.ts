import type { CtxRelayAgents } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { attOf, sendFrame } from "../sockets";
import { onAgentsTouch } from "./agents-touch";
import type { Frame } from "./agents-mirror-of";

// 人员池读副本 (#1803): relay 连接带 agents=1 的打这个标签; 主 DO 每次事件末与内存调度状态变了时重算颁发人的镜像, 和上次推给这条连接的不同才推
export const CTX_AGENTS_TAG = "ctxag";
// 一次重算里又被叫到 (重算自己的读带出的) 最多再算几轮, 防止自激
const AGAIN_MAX = 3;

type WsHost = { getWebSockets(tag?: string): WebSocket[] };

/** 推镜像: 叫一声排一次重算 (同一轮里叫多次只算一次), 每条带标签的连接只推和上次不同的。 */
export class AgentsMirrorPush {
  private readonly sent = new WeakMap<WebSocket, string>();
  private running: Promise<void> | null = null;
  private again = 0;

  constructor(
    private readonly core: () => Core,
    private readonly host: WsHost | null,
  ) {
    onAgentsTouch(() => this.poke());
  }

  /** 排一次重算; 返回它跑完的 promise (事件末等它, 保证回包前已推)。 */
  poke(): Promise<void> {
    if (!this.host?.getWebSockets(CTX_AGENTS_TAG).length) return Promise.resolve();
    if (this.running) return void (this.again = Math.max(this.again, 1)), this.running;
    this.running = Promise.resolve().then(() => this.loop());
    return this.running;
  }

  private async loop(): Promise<void> {
    try {
      for (let n = 0; n <= AGAIN_MAX; n++) {
        this.again = 0;
        await this.flush();
        if (!this.again) break;
      }
    } finally {
      this.running = null;
    }
  }

  private async flush(): Promise<void> {
    const core = this.core();
    const now = Date.now();
    const { agentsMirrorOf } = await import("./agents-mirror-of");
    const memo = new Map<string, Promise<Frame>>();
    for (const ws of this.host?.getWebSockets(CTX_AGENTS_TAG) ?? []) {
      let gid: string | undefined;
      try {
        gid = attOf(ws).ctx;
      } catch {
        continue;
      }
      const g = gid ? core.ctx.store.grant(gid) : null;
      if (!g || g.expires <= now) continue;
      if (!memo.has(g.id)) memo.set(g.id, agentsMirrorOf(core, g, now).catch(() => ({ t: "ctx_relay_agents", mirror: null }) as Frame));
      const frame = await memo.get(g.id)!;
      const body = JSON.stringify(frame);
      if (this.sent.get(ws) === body) continue;
      this.sent.set(ws, body);
      sendFrame(ws, { ...frame, ts: now } satisfies CtxRelayAgents);
    }
  }
}
