import { PATH_CHAT_TURNS, TURN_FRAME, type ChatTurns, type LiveTurn } from "@hx-aioa/protocol";
import { api, fill } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";
import { liveFrame } from "./live-turns-model";

// 进行中的回合卡 (#22166): 只在内存, 不进聊天缓存与游标; 长连接的临时帧随时改, 打开群 (刷新) 时取一次整份, 新连接时服务端再补整份
class LiveTurnStore {
  readonly changed = new Emitter<void>();
  private map = new Map<string, LiveTurn[]>();

  attach(): () => void {
    const off = link.frames.on((f) => {
      // 新连接: 服务端紧接着补此刻有进行中卡的群 (同在线状态), 其余群视为没有
      if (f.t === "welcome") {
        if (!this.map.size) return;
        this.map = new Map();
        return this.changed.emit();
      }
      const next = liveFrame(this.map, f as Record<string, unknown>);
      if (!next) return;
      this.map = next;
      this.changed.emit();
    });
    return () => {
      off();
      this.map = new Map();
    };
  }

  get = (channel: string): readonly LiveTurn[] | undefined => this.map.get(channel);

  /** 打开群与刷新时取这个群进行中的卡 (纯 CF 部署回空); 取不到不报错, 等长连接的帧。 */
  async load(channel: string): Promise<void> {
    const r = await api<ChatTurns>(fill(PATH_CHAT_TURNS, channel)).catch(() => null);
    if (!r) return;
    const next = liveFrame(this.map, { t: TURN_FRAME, channel, turns: r.turns, full: true });
    if (!next) return;
    this.map = next;
    this.changed.emit();
  }
}

export const liveTurns = new LiveTurnStore();
