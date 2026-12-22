// 表情反应 (#999 片2) 的纯逻辑: 不碰网络与浏览器, reactions.check.ts 直接测
// 对接约定 (#999 片1 服务端, 以 #999 里写定的为准, 对不上只改 REACT_WIRE 与 fromWire):
//   消息带 reactions: [{ emoji, users: [{ id, name }] }], 按第一次有人贴的先后排
//   PUT    /api/v1/events/seq/:seq/reactions  { emoji }      贴, 回 { reactions } (同 PATH_EVENT_BY_SEQ 一族)
//   DELETE /api/v1/events/seq/:seq/reactions?emoji=<emoji>   取消, 回 { reactions }
//   推送帧 { t: "reaction", seq, channel, reactions }   别人贴了 / 取消了, 整条消息的反应一起下发
export type ReactUser = { id: string; name: string };
export type Reaction = { emoji: string; users: ReactUser[] };

export const REACT_WIRE = {
  path: (seq: number) => `/api/v1/events/seq/${seq}/reactions`,
  frame: "reaction",
} as const;

// 快捷表情: 对标 Telegram 长按那一排, 先给最常用的六个
export const QUICK_EMOJI = ["👍", "❤️", "😂", "🎉", "👀", "🙏"] as const;
// 一条消息最多显示几种, 多的折成 "+n"
export const MAX_SHOWN = 8;
// 提示里最多列几个名字
export const MAX_NAMES = 10;

const isUser = (u: unknown): u is ReactUser => !!u && typeof (u as ReactUser).id === "string";

// 服务端给的可能缺字段: 丢掉没有表情或没人的, 名字缺了用 id 顶
export function fromWire(raw: unknown): Reaction[] {
  if (!Array.isArray(raw)) return [];
  const out: Reaction[] = [];
  for (const r of raw) {
    const emoji = typeof r?.emoji === "string" ? r.emoji : "";
    const users = Array.isArray(r?.users) ? r.users.filter(isUser).map((u: ReactUser) => ({ id: u.id, name: u.name || u.id })) : [];
    if (emoji && users.length) out.push({ emoji, users });
  }
  return out;
}

export const mineIn = (r: Reaction, me: string | undefined): boolean => !!me && r.users.some((u) => u.id === me);

// 点一下: 贴过就取消, 没贴过就贴上 (同一个人同一种表情只算一次); 不改原数组
export function applyToggle(list: readonly Reaction[], emoji: string, me: ReactUser): Reaction[] {
  const at = list.findIndex((r) => r.emoji === emoji);
  if (at < 0) return [...list, { emoji, users: [me] }];
  const r = list[at]!;
  const users = mineIn(r, me.id) ? r.users.filter((u) => u.id !== me.id) : [...r.users, me];
  const next = [...list];
  if (users.length) next[at] = { emoji, users };
  else next.splice(at, 1);
  return next;
}

// 提示文字: "小明, 小红 贴了 👍"; 人多时 "小明, 小红 等 12 人"
export function whoLine(r: Reaction, me: string | undefined): string {
  const names = r.users.slice(0, MAX_NAMES).map((u) => (u.id === me ? "你" : u.name));
  const more = r.users.length > MAX_NAMES ? ` 等 ${r.users.length} 人` : "";
  return `${names.join(", ")}${more} 贴了 ${r.emoji}`;
}

export type ReactDeps = {
  // 发请求, 回服务端那条消息最新的 reactions; 失败抛错 (未登录 / 无权 / 没连上)
  call: (seq: number, emoji: string, on: boolean) => Promise<unknown>;
  me: () => ReactUser | undefined;
};
export type ToggleResult = { ok: true } | { ok: false; reason: string };

// 每条消息的反应: 先用消息自带的, 本地点了先乐观改, 服务端回来或推送帧到了以服务端为准, 失败回滚
export class ReactionStore {
  private readonly over = new Map<number, Reaction[]>();
  private readonly subs = new Set<() => void>();
  private version = 0;
  constructor(private readonly deps: ReactDeps) {}

  subscribe = (fn: () => void): (() => void) => {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  };
  snapshot = (): number => this.version;

  of(seq: number, own: unknown): Reaction[] {
    return this.over.get(seq) ?? fromWire(own);
  }

  // 推送帧: 别人贴了或取消了
  onFrame(f: { t: string } & Record<string, unknown>): boolean {
    if (f.t !== REACT_WIRE.frame || typeof f.seq !== "number") return false;
    this.set(f.seq, fromWire(f.reactions));
    return true;
  }

  async toggle(seq: number, own: unknown, emoji: string): Promise<ToggleResult> {
    const me = this.deps.me();
    if (!me) return { ok: false, reason: "还没登录, 登录后再贴" };
    const before = this.of(seq, own);
    const on = !before.some((r) => r.emoji === emoji && mineIn(r, me.id));
    this.set(seq, applyToggle(before, emoji, me));
    try {
      const got = await this.deps.call(seq, emoji, on);
      // 服务端回了整条的反应就用它; 没回 (旧服务端回空) 保留乐观结果
      if (got && typeof got === "object" && "reactions" in got) this.set(seq, fromWire((got as { reactions: unknown }).reactions));
      return { ok: true };
    } catch (e) {
      this.set(seq, before);
      return { ok: false, reason: (e as Error)?.message || "没贴上, 稍后再试" };
    }
  }

  private set(seq: number, list: Reaction[]): void {
    this.over.set(seq, list);
    this.version++;
    for (const fn of this.subs) fn();
  }
}
