import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

// 故意写错 (#1672 守门演示, 不合入): 总线外寻址, 总线外接 WS, 新 DO 类
export class EvilDo extends DurableObject<Env> {
  open(server: WebSocket) {
    this.env.HUB.get(this.env.HUB.idFromName("main"));
    this.ctx.acceptWebSocket(server, ["evil"]);
  }
}
