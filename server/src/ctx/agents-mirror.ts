import type { CtxRelayAgents } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { attOf, sendFrame } from "../sockets";
import { onAgentsTouch } from "./agents-touch";
import type { Frame } from "./agents-mirror-of";

// 人员池读副本 (#1803): relay 连接带 agents=1 的打这个标签; 调度状态或读数簿变了只记一笔, 事件末才重算颁发人的镜像, 和上次推给这条连接的不同才推
export const CTX_AGENTS_TAG = "ctxag";
// 一次重算里又被叫到 (重算自己的读带出的) 最多再算几轮, 防止自激
const AGAIN_MAX = 3;

type WsHost = { getWebSockets(tag?: string): WebSocket[] };

/** 推镜像: 变了记脏 (实例新起时也算脏, 回收前推过的状态可能已丢), 事件末 flush 脏的; 每条带标签的连接只推和上次不同的。 */
export class AgentsMirrorPush {
  private readonly sent = new WeakMap<WebSocket, string>();
  private dirty = true;
  private running: Promise<void> | null = null;

  constructor(
    private readonly core: () => Core,
    private readonly host: WsHost | null,
  ) {
    onAgentsTouch(() => void (this.dirty = true));
  }

  /** 事件末: 脏了且有带标签的连接才重算; 返回它跑完的 promise。 */
  poke(): Promise<void> {
    if (!this.dirty || !this.host?.getWebSockets(CTX_AGENTS_TAG).length) return this.running ?? Promise.resolve();
    this.running ??= Promise.resolve()
      .then(() => this.loop())
      .finally(() => (this.running = null));
    return this.running;
  }

  private async loop(): Promise<void> {
    for (let n = 0; n <= AGAIN_MAX && this.dirty; n++) {
      this.dirty = false;
      await this.flush();
    }
  }

  private async flush(): Promise<void> {
    const core = this.core();
    const now = Date.now();
    const { agentsMirrorOf } = await import("./agents-mirror-of");
    // 镜像只看颁发人与有没有 dispatch (#2292): 同一颁发人的几十条上游连接一轮只算一份, 序列化也只做一次
    const memo = new Map<string, Promise<{ frame: Frame; body: string }>>();
    for (const ws of this.host?.getWebSockets(CTX_AGENTS_TAG) ?? []) {
      let gid: string | undefined;
      try {
        gid = attOf(ws).ctx;
      } catch {
        continue;
      }
      const g = gid ? core.ctx.store.grant(gid) : null;
      if (!g || g.expires <= now) continue;
      const key = `${g.uid}\u0000${g.perms.includes("dispatch") ? 1 : 0}`;
      if (!memo.has(key))
        memo.set(
          key,
          agentsMirrorOf(core, g, now)
            .catch(() => ({ t: "ctx_relay_agents", mirror: null }) as Frame)
            .then((frame) => ({ frame, body: JSON.stringify(frame) })),
        );
      const { frame, body } = await memo.get(key)!;
      if (this.sent.get(ws) === body) continue;
      this.sent.set(ws, body);
      sendFrame(ws, { ...frame, ts: now } satisfies CtxRelayAgents);
    }
  }
}
