import { PATH_DRIVE } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, ERR_FORBIDDEN, GET, POST } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail } from "../http";
import type { ActionFn } from "../plugins/sdk/types";
import { ownerData } from "../plugins/who";
import { DriveCache } from "./cache";
import { DriveFs } from "./client";
import { LAZY_OPS, OPS } from "./ops";
import { DriveFail } from "./relay";

// 网盘给 Agent 的动作 (#1912): 走与 Worker 同一套 OPS, 权限照界面: 主人全盘, 子号只在主人授权的文件夹里, 只读授权不能写
const CODE_UNAVAILABLE = "drive_unavailable";
const JSON_TYPE = "application/json";
type Args = Record<string, unknown>;

async function driveFor(c: ReqCtx, write: boolean): Promise<{ fs: DriveFs; owner: string }> {
  const base = DriveFs.from(c.core.env);
  if (!base) throw new ApiFail(503, CODE_UNAVAILABLE, "服务端还没接入 HX-CF-Drive");
  if (ownerData(c, write)) return { fs: base, owner: c.who.owner ? c.who.user?.id || "owner" : c.core.users.ownerId() };
  const uid = c.who.owner ? undefined : c.who.member?.user.id;
  const g = uid ? (await c.core.config.driveGrants()).find((x) => x.user === uid) : undefined;
  if (!uid || !g || (write && g.mode !== "write")) throw new ApiFail(403, CODE_FORBIDDEN, g ? "只读授权, 不能改动" : ERR_FORBIDDEN);
  return { fs: base.within(g.path), owner: uid };
}

/** 按 "方法 子路径" 调一个网盘操作; GET 的入参进查询串, 其余进 JSON 正文; 出错抛 ApiFail。 */
async function op(c: ReqCtx, key: string, args: Args, write = false): Promise<unknown> {
  const { fs, owner } = await driveFor(c, write);
  const [method, sub] = key.split(" ") as [string, string];
  const url = new URL(`${PATH_DRIVE}${sub}`, c.url);
  if (method === GET) for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const req = new Request(url, { method, headers: { "content-type": JSON_TYPE }, ...(method === GET ? {} : { body: JSON.stringify(args) }) });
  const cache = await DriveCache.of(fs, owner);
  try {
    if (!LAZY_OPS.has(key)) await fs.ready();
    const res = await OPS[key]!(fs, req, url, cache);
    const out = (await res.json()) as { error?: string; code?: string };
    if (!res.ok) throw new ApiFail(res.status, out.code ?? "drive", out.error ?? "网盘请求失败");
    return out;
  } catch (e) {
    if (e instanceof DriveFail) throw new ApiFail(e.status, e.code, e.message);
    throw e;
  } finally {
    if (write) await cache.bump();
  }
}

const pick = (a: Args, keys: string[]): Args => Object.fromEntries(keys.filter((k) => a[k] !== undefined).map((k) => [k, a[k]]));

export const DRIVE_ACTIONS: Record<string, ActionFn<null>> = {
  list: (_s, _u, a, c) => op(c, `${GET} /list`, pick(a, ["path"])),
  search: (_s, _u, a, c) => op(c, `${GET} /search`, pick(a, ["q"])),
  stats: (_s, _u, _a, c) => op(c, `${GET} /stats`, {}),
  mkdir: (_s, _u, a, c) => op(c, `${POST} /mkdir`, pick(a, ["path"]), true),
};
