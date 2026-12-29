import {
  CHAT_SYNC_AVATARS,
  PATH_AVATAR_DEFAULTS,
  PATH_AVATAR_LOCAL,
  PATH_AVATAR_PACK,
  PATH_AVATAR_PACKS,
  PATH_AVATAR_REF,
  PATH_AVATAR_STATE,
  USER_PACK_PREFIX,
  type AvatarHolder,
  type AvatarHolderRow,
  type AvatarKind,
  type AvatarPack,
  type AvatarPackPatch,
  type AvatarPackPost,
  type AvatarRef,
  type AvatarShown,
  type AvatarState,
} from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { api, authChanged, currentUser, fill } from "./auth";
import { accountRow, applyDefault, applyPackAdd, applyPackDrop, applyPackPatch, applyRef, LEGACY_FACES_CACHE, localPlan, parseState } from "./avatar-state-model";
import { link } from "./link";

// 头像统一 (#2123, 契约 protocol/src/v1/avatar.ts): 谁的头像指向哪里, 头像包, 没设时用哪个包, 都只在服务端 GET avatar-state 一份;
// 有人改了 (任何设备, 任何端) 服务端推 chat_sync topic avatars, 这里重取。写操作先改本地那份再发, 失败退回并 toast 原因 + 重试 (patterns/feedback.md 第 5 条)。
// 本机缓存上一份 (按账号), 首屏不闪兜底图; 缓存只是服务端结果的副本, 不是本机自己的选择。

const CACHE = "aioa.avatarState.";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

class AvatarStore {
  private s: AvatarState | null = null;
  private listeners = new Set<() => void>();
  private started = false;
  private loading: Promise<void> | null = null;
  private again = false;
  private localDone = false;

  readonly subscribe = (fn: () => void): (() => void) => {
    this.start();
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  state(): AvatarState | null {
    return this.s;
  }

  /** 第一次用到时开始: 读缓存, 取一次, 听 chat_sync avatars 与登录变化。 */
  start(): void {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    this.s = this.readCache();
    link.frames.on((f) => {
      if (f.t === "chat_sync" && f.topic === CHAT_SYNC_AVATARS) void this.load();
    });
    authChanged.on((u) => {
      this.localDone = false;
      if (u) void this.load();
      else this.adopt(null);
    });
    if (currentUser()) void this.load();
  }

  /** 重取一次; 正在取时再来一次只排一轮 (推送连着来不重复打)。 */
  load(): Promise<void> {
    if (this.loading) {
      this.again = true;
      return this.loading;
    }
    this.loading = (async () => {
      try {
        do {
          this.again = false;
          const r = parseState(await api<unknown>(PATH_AVATAR_STATE));
          if (r) this.adopt(r);
        } while (this.again);
        void this.reportLocal();
      } catch {
        // 读不到时留着旧的 (缓存或上一份), 下次推送或重连再取
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  private adopt(s: AvatarState | null): void {
    this.s = s;
    const uid = currentUser()?.id;
    if (uid) {
      if (s) localStorage.setItem(CACHE + uid, JSON.stringify(s));
      else localStorage.removeItem(CACHE + uid);
    }
    for (const fn of this.listeners) fn();
  }

  private readCache(): AvatarState | null {
    const uid = currentUser()?.id;
    if (!uid) return null;
    try {
      return parseState(JSON.parse(localStorage.getItem(CACHE + uid) ?? "null"));
    } catch {
      return null;
    }
  }

  /**
   * 乐观写: 先换上 next (没读到 state 时不乐观), 发 call; 回包是整份 state 就用它, 否则重取一次 (服务端算哈希与跟账号)。
   * 失败退回发之前那份, toast 原因带重试, 并把错抛给调用方 (弹层里的按钮停转圈)。
   */
  private async write<T>(next: ((s: AvatarState) => AvatarState) | null, call: () => Promise<T>, what: string, quiet = false): Promise<T> {
    const before = this.s;
    if (before && next) this.adopt(next(before));
    try {
      const r = await call();
      const whole = parseState(r);
      if (whole) this.adopt(whole);
      else await this.load();
      return r;
    } catch (e) {
      if (before) this.adopt(before);
      if (!quiet) kitToast.error(`${what}: ${errText(e)}`, { retry: () => this.write(next, call, what).catch(() => undefined) });
      throw e;
    }
  }

  /** 给一个对象设头像 (PUT ref); null 是恢复默认 (删自己那行, 接了账号的回到跟账号)。上传的图走 core/face-save.ts 的 saveFace ({ kind: "holder" }) 换 id 后调这里; quiet 时失败不 toast (调用方自己报)。 */
  setRef(holder: AvatarHolder, ref: AvatarRef | null, o: { quiet?: boolean } = {}): Promise<unknown> {
    return this.write((s) => applyRef(s, holder, ref), () => api(PATH_AVATAR_REF, { method: "PUT", body: JSON.stringify({ holder, ref }) }), ref ? "没换成" : "没恢复成默认", o.quiet);
  }

  /** 某一类对象没设头像时用哪个包 (PUT defaults); null 不套包 (系统发送者画来源图形)。 */
  setDefault(kind: AvatarKind, pack: string | null): Promise<unknown> {
    return this.write((s) => applyDefault(s, kind, pack), () => api(PATH_AVATAR_DEFAULTS, { method: "PUT", body: JSON.stringify({ kind, pack }) }), "没改成默认包");
  }

  /** 新建头像包 (POST packs, 图先各自上传成 id); 回新包的 id。 */
  async addPack(p: AvatarPackPost): Promise<string | null> {
    const temp: AvatarPack = { id: `${USER_PACK_PREFIX}new-${Date.now().toString(36)}`, name: p.name, source: "user", for: p.for, items: p.items, at: Date.now() };
    const r = await this.write((s) => applyPackAdd(s, temp), () => api<unknown>(PATH_AVATAR_PACKS, { method: "POST", body: JSON.stringify(p) }), "没建成头像包");
    const o = (r && typeof r === "object" ? r : {}) as { id?: unknown; pack?: { id?: unknown } };
    const id = typeof o.pack?.id === "string" ? o.pack.id : typeof o.id === "string" ? o.id : null;
    return id ?? this.s?.packs.find((x) => x.source === "user" && x.name === p.name)?.id ?? null;
  }

  /** 改自己的包 (PATCH): 改名, 给谁用, 加图删图 (items 整份)。 */
  patchPack(id: string, p: AvatarPackPatch): Promise<unknown> {
    return this.write((s) => applyPackPatch(s, id, p), () => api(fill(PATH_AVATAR_PACK, id), { method: "PATCH", body: JSON.stringify(p) }), "没改成头像包");
  }

  dropPack(id: string): Promise<unknown> {
    return this.write((s) => applyPackDrop(s, id), () => api(fill(PATH_AVATAR_PACK, id), { method: "DELETE" }), "没删成头像包");
  }

  /**
   * 迁移第 4 步 (#30295): 新版第一次读到 state 后, 主人把本机还留着的看板娘序号报一次 (POST local, 账号还没行才收, 先报的设备算数), 报完删本机键;
   * 成员的本机选择只是自己的偏好, 直接删。旧的 caFaces 本机缓存一并删掉 (改读服务端下发)。
   */
  private async reportLocal(): Promise<void> {
    const s = this.s;
    if (this.localDone || !s) return;
    this.localDone = true;
    localStorage.removeItem(LEGACY_FACES_CACHE);
    const local: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) local[k] = localStorage.getItem(k) ?? "";
    }
    const plan = localPlan(local, s);
    const sent = await Promise.all(plan.posts.map((b) => api(PATH_AVATAR_LOCAL, { method: "POST", body: JSON.stringify(b) }).then(() => true, () => false)));
    // 有一条没报上就留着本机键, 下次再报 (服务端只在账号还没行时收, 重报无害)
    if (sent.every(Boolean)) for (const k of plan.drop) localStorage.removeItem(k);
    if (plan.posts.length && sent.some(Boolean)) await this.load();
  }
}

export const avatarState = new AvatarStore();

const snap = () => avatarState.state();
/** 整份头像 state (设置页, 换头像窗口); 还没读到为 null。 */
export function useAvatarState(): AvatarState | null {
  return useSyncExternalStore(avatarState.subscribe, snap, snap);
}

/** 一个对象那一行 (换头像窗口用); 没列出来给 undefined。 */
export function useHolderRow(holder: AvatarHolder | null | undefined): AvatarHolderRow | undefined {
  const s = useAvatarState();
  return holder ? s?.holders.find((h) => h.holder === holder) : undefined;
}

/** 网关账号现在画哪张 (服务端算好的): 给了网关按 acct:<网关>/<账号>, 老调用方只有账号 id 时按账号 id 找。 */
export function useAccountShown(accountId: string, gateway?: string): AvatarShown | undefined {
  const s = useAvatarState();
  return accountRow(s, accountId, gateway)?.shown;
}
