import { hxoaRemotesOf, type HxoaReach, type HxoaState, type HxoaToken, type HxoaWorker, type HxoaWorkspace } from "@hx-aioa/protocol";

// hxoad 回包 (state, 连接令牌, reach 简报) 按白名单读成协议类型; 读不到的字段给零值或不带
export type Obj = Record<string, unknown>;
export const str = (o: Obj, k: string) => (typeof o[k] === "string" ? (o[k] as string) : "");
export const num = (o: Obj, k: string) => (typeof o[k] === "number" ? (o[k] as number) : 0);
export const obj = (v: unknown): Obj => (typeof v === "object" && v !== null ? (v as Obj) : {});

// hxoa 的零值时间是 0001-01-01, 当作没有
const time = (o: Obj, k: string) => (str(o, k) && !str(o, k).startsWith("0001") ? { [k === "last_seen" ? "lastSeen" : k]: str(o, k) } : {});

function worker(v: unknown): HxoaWorker | undefined {
  if (v === undefined || v === null) return undefined;
  const w = obj(v);
  const dirty = Array.isArray(w.dirty) ? w.dirty.filter((d): d is string => typeof d === "string") : [];
  return { exists: w.exists === true, branch: str(w, "branch"), ...(str(w, "ahead") ? { ahead: str(w, "ahead") } : {}), ...(str(w, "behind") ? { behind: str(w, "behind") } : {}), ...(dirty.length ? { dirty } : {}) };
}

const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** 连接令牌只留展示用字段 (白名单), 密钥在 call 收到时已删; ro / paths 是 hxoa#29 起才有。 */
export function toToken(v: unknown): HxoaToken {
  const t = obj(v);
  const w = worker(t.worker);
  const paths = strs(t.paths);
  return {
    id: str(t, "id"),
    label: str(t, "label"),
    online: t.online === true,
    ...time(t, "last_seen"),
    ...(str(t, "last_ip") ? { lastIp: str(t, "last_ip") } : {}),
    ops: num(t, "ops"),
    ...(w ? { worker: w } : {}),
    ...(str(t, "home") ? { home: str(t, "home") } : {}),
    ...(t.auto === true ? { auto: true } : {}),
    ...(t.ro === true ? { ro: true } : {}),
    ...(paths.length ? { paths } : {}),
    // hxoa#87: 临时连接 (2.30.8 前的 hxoad 不给)
    ...(t.temp === true || t.kind === "temp" ? { temp: true } : {}),
    ...(t.keep === true ? { keep: true } : {}),
    ...(str(t, "recycle_at") ? { recycleAt: str(t, "recycle_at") } : {}),
  };
}

/** hxoad 的 reach 简报 (state 与连接提示都带): 最近一次公网自测, 这一串失败从何时起, 公网地址。 */
export function toReach(v: unknown): HxoaReach | undefined {
  if (v === undefined || v === null) return undefined;
  const r = obj(v);
  const l = obj(r.last);
  const last = typeof l.ok === "boolean" ? { ok: l.ok, at: str(l, "at"), ms: num(l, "ms"), ...(str(l, "via") ? { via: str(l, "via") } : {}), ...(str(l, "detail") ? { detail: str(l, "detail") } : {}) } : undefined;
  return { ...(last ? { last } : {}), ...(str(r, "down_since") ? { downSince: str(r, "down_since") } : {}), ...(str(r, "url") ? { url: str(r, "url") } : {}) };
}

export function toState(v: Obj): HxoaState {
  const ws = Array.isArray(v.workspaces) ? v.workspaces : [];
  const tun = obj(v.tunnel);
  return {
    server: str(v, "server"),
    publicUrl: str(v, "public_url"),
    ...(str(tun, "mode") ? { tunnel: { mode: str(tun, "mode"), state: str(tun, "state"), ...(str(tun, "url") ? { url: str(tun, "url") } : {}), ...(str(tun, "error") ? { error: str(tun, "error") } : {}) } } : {}),
    ...(toReach(v.reach) ? { reach: toReach(v.reach) } : {}),
    workspaces: ws.map((raw): HxoaWorkspace => {
      const w = obj(raw);
      return {
        id: str(w, "id"),
        name: str(w, "name"),
        path: str(w, "path"),
        workers: w.workers === true,
        exec: w.exec === true,
        git: w.git === true,
        ...(str(w, "branch") ? { branch: str(w, "branch") } : {}),
        ...(str(w, "home") ? { home: str(w, "home") } : {}),
        ...(w.home_lib === true ? { homeLib: true } : {}),
        ...hxoaRemotesOf(w.remotes),
        online: num(w, "online"),
        tokens: (Array.isArray(w.tokens) ? w.tokens : []).map(toToken),
        ...(w.temp === true ? { temp: true } : {}),
        ...(num(w, "temp_tokens") ? { tempTokens: num(w, "temp_tokens") } : {}),
      };
    }),
  };
}
