import type { CloudAgentDirect } from "@hx-aioa/protocol";

// 网关管理密钥 (#1737 v2 P2): 第一次经 /direct 取一次, 之后存 IndexedDB, 用浏览器里生成的不可导出 AES-GCM 密钥包一层 (页面脚本拿不到原始密钥字节); 网关回 401 才重取, 退出登录清掉
const DB = "aioa-ca-keys";
const STORE = "keys";
const WRAP = "wrap";
const IV_BYTES = 12;

type Sealed = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer };

let dbp: Promise<IDBDatabase> | null = null;
const req = <T>(r: IDBRequest<T>) => new Promise<T>((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))));

function db(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("没有 IndexedDB"));
  return (dbp ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ((dbp = null), no(r.error));
  }));
}

async function get<T>(k: string): Promise<T | undefined> {
  return req((await db()).transaction(STORE).objectStore(STORE).get(k)) as Promise<T | undefined>;
}
async function put(k: string, v: unknown): Promise<void> {
  await req((await db()).transaction(STORE, "readwrite").objectStore(STORE).put(v, k));
}
async function del(k: string): Promise<void> {
  await req((await db()).transaction(STORE, "readwrite").objectStore(STORE).delete(k));
}

let wrapp: Promise<CryptoKey> | null = null;
/** 包密钥: 不可导出, 只存成 CryptoKey 对象 (结构化克隆进 IndexedDB), 没有就生成一把。 */
function wrapKey(): Promise<CryptoKey> {
  return (wrapp ??= (async () => {
    const had = await get<CryptoKey>(WRAP);
    if (had) return had;
    const k = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await put(WRAP, k);
    return k;
  })().catch((e) => ((wrapp = null), Promise.reject(e))));
}

async function seal(v: CloudAgentDirect): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  return { iv, data: await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await wrapKey(), new TextEncoder().encode(JSON.stringify(v))) };
}

async function unsealed(s: Sealed | undefined): Promise<CloudAgentDirect | null> {
  if (!s) return null;
  try {
    const v = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: s.iv }, await wrapKey(), s.data))) as CloudAgentDirect;
    return typeof v?.base === "string" && typeof v.token === "string" ? v : null;
  } catch {
    return null;
  }
}

const mem = new Map<string, CloudAgentDirect>();
const flights = new Map<string, Promise<CloudAgentDirect>>();
const slot = (uid: string, gateway: string) => `k:${uid}:${gateway}`;

/** 这条接入的管理密钥: 内存 → IndexedDB → fetch (CF /direct, 每台设备每把密钥一次); force 是网关回了 401, 丢掉旧的重取。 */
export function caAdminKey(uid: string, gateway: string, fetch: () => Promise<CloudAgentDirect>, force = false): Promise<CloudAgentDirect> {
  const k = slot(uid, gateway);
  if (force) mem.delete(k);
  const hit = mem.get(k);
  if (hit) return Promise.resolve(hit);
  const going = flights.get(k);
  if (going && !force) return going;
  const p = (async () => {
    const stored = force ? null : await get<Sealed>(k).then(unsealed, () => null);
    const v = stored ?? (await fetch());
    mem.set(k, v);
    if (!stored) await seal(v).then((s) => put(k, s), () => undefined);
    return v;
  })().finally(() => flights.delete(k));
  flights.set(k, p);
  return p;
}

/** 丢掉一条接入的密钥 (删接入时), 不给 gateway 就丢这个账号的全部 (退出登录)。 */
export async function caAdminKeyDrop(uid: string, gateway?: string): Promise<void> {
  for (const k of [...mem.keys()]) if (gateway ? k === slot(uid, gateway) : k.startsWith(`k:${uid}:`) || !uid) mem.delete(k);
  try {
    if (gateway) return await del(slot(uid, gateway));
    const store = (await db()).transaction(STORE, "readwrite").objectStore(STORE);
    for (const k of (await req(store.getAllKeys())) as string[]) if (k !== WRAP && (!uid || k.startsWith(`k:${uid}:`))) await del(k);
  } catch {
    // 没有 IndexedDB 时只有内存这份
  }
}
