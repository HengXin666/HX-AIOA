import { DRIVE_MODES, DRIVE_PASS_PREFIX, DRIVE_PASS_TTL_MS, type DriveMode, HEADER_DRIVE_PASS, normalizeDrivePath } from "@hx-aioa/protocol";
import { credentialOf, hmac, isOwnerToken, safeEqual } from "../auth";
import type { Env } from "../env";

// 通行证只认 Worker 与 Hub 都有的密钥, 与文件票据同一把
const secretOf = (env: Env) => env.TOKEN_SECRET || env.AUTH_TOKEN;
const UID_RE = /^[\w-]{1,64}$/;
const OWNER_PARTS = 3;
const SCOPED_PARTS = 5;

export type PassScope = { path: string; mode: DriveMode };
export type PassWho = { uid: string; scope?: PassScope };

// 路径里可能有点号, 用 base64url 装进通行证
const enc = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function dec(s: string): string | null {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}
const text = (uid: string, exp: number, scope?: PassScope) => (scope ? `drive:${uid}:${exp}:${scope.mode}:${scope.path}` : `drive:${uid}:${exp}`);

/** 签一张网盘通行证; 主人不带 scope (整个网盘), 成员 (#188) 带授权的文件夹与读写。 */
export async function signPass(env: Env, uid: string, now = Date.now(), scope?: PassScope): Promise<{ pass: string; expires: number }> {
  const exp = now + DRIVE_PASS_TTL_MS;
  const sig = await hmac(secretOf(env), text(uid, exp, scope));
  const mid = scope ? `${scope.mode}.${enc(scope.path)}.` : "";
  return { pass: `${DRIVE_PASS_PREFIX}${uid}.${exp}.${mid}${sig}`, expires: exp };
}

/** 校验通行证; 也接受 AUTH_TOKEN (脚本)。通过返回身份 (AUTH_TOKEN 为 "owner") 与成员的授权范围, 否则 null。 */
export async function checkPass(env: Env, req: Request, url: URL, now = Date.now()): Promise<PassWho | null> {
  const raw = req.headers.get(HEADER_DRIVE_PASS) ?? "";
  if (raw.startsWith(DRIVE_PASS_PREFIX)) {
    const parts = raw.slice(DRIVE_PASS_PREFIX.length).split(".");
    if (parts.length !== OWNER_PARTS && parts.length !== SCOPED_PARTS) return null;
    const [uid, e] = parts;
    const sig = parts[parts.length - 1];
    const exp = Number(e);
    if (!uid || !sig || !UID_RE.test(uid) || !Number.isFinite(exp) || exp < now) return null;
    let scope: PassScope | undefined;
    if (parts.length === SCOPED_PARTS) {
      const mode = parts[2] as DriveMode;
      const path = normalizeDrivePath(dec(parts[3] ?? "") ?? "");
      if (!DRIVE_MODES.includes(mode) || !path) return null;
      scope = { path, mode };
    }
    return safeEqual(sig, await hmac(secretOf(env), text(uid, exp, scope))) ? { uid, ...(scope ? { scope } : {}) } : null;
  }
  return isOwnerToken(credentialOf(req, url), env.AUTH_TOKEN) ? { uid: "owner" } : null;
}
