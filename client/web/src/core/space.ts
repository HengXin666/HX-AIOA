import { PATH_CHAT_SPACE, PATH_CHAT_SPACE_HISTORY, PATH_CHAT_SPACE_RAW, type FileHistoryReply, type FileLevel, type FilePutReply, type FilePutReq, type FilesTree } from "@hx-aioa/protocol";
import { useCallback, useEffect, useState } from "react";
import { accessToken, api, ApiError, fill } from "./auth";

// 作用域文件 (#2263) 的数据层: 合成树按指纹缓存 (带 have, 没变服务端不回 files), 正文按 (层, 路径, 指纹) 缓存; 打开页时取一次, 自己写完再取, 不轮询
export type SpaceTree = FilesTree & { files: NonNullable<FilesTree["files"]> };

const trees = new Map<string, SpaceTree>();
const bodies = new Map<string, string>();
const bodyKey = (channel: string, level: FileLevel, path: string, sha: string) => `${channel}\n${level}\n${path}\n${sha}`;
const q = (o: Record<string, string>) => `?${new URLSearchParams(o)}`;

export const cachedTree = (channel: string): SpaceTree | null => trees.get(channel) ?? null;

/** 本机缓存里某一版的正文 (按指纹): 修订对比用, raw 只给当前版。 */
export const cachedBody = (channel: string, level: FileLevel, path: string, sha: string): string | undefined => bodies.get(bodyKey(channel, level, path, sha));

/** 取合成树: 手上有指纹就带 have, 服务端回 same 时沿用缓存的文件表。 */
export async function loadTree(channel: string): Promise<SpaceTree> {
  const prev = trees.get(channel);
  const t = await api<FilesTree>(fill(PATH_CHAT_SPACE, channel) + (prev?.sha ? q({ have: prev.sha }) : ""));
  const next: SpaceTree =
    t.same && prev
      ? { ...prev, layers: t.layers ?? prev.layers }
      : {
          room: t.room,
          sha: t.sha,
          layers: t.layers ?? [],
          files: t.files ?? [],
        };
  trees.set(channel, next);
  return next;
}

/** 一个文件的正文 (纯文本); sha 已知时按它缓存, 被盖住的远层不知道指纹就每次取。 */
export async function loadRaw(channel: string, level: FileLevel, path: string, sha?: string): Promise<string> {
  const key = sha ? bodyKey(channel, level, path, sha) : null;
  const hit = key ? bodies.get(key) : undefined;
  if (hit !== undefined) return hit;
  const token = await accessToken();
  if (!token) throw new ApiError(401, "登录已失效");
  const res = await fetch(fill(PATH_CHAT_SPACE_RAW, channel) + q({ level, path }), { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? `读取失败 (${res.status})`);
  }
  const text = await res.text();
  const got = res.headers.get("x-file-sha") ?? sha;
  if (got) bodies.set(bodyKey(channel, level, path, got), text);
  return text;
}

export const loadHistory = (channel: string, level: FileLevel, path: string): Promise<FileHistoryReply> => api<FileHistoryReply>(fill(PATH_CHAT_SPACE_HISTORY, channel) + q({ level, path }));

/** 写一层的一个文件; 写了就重取树, 新正文直接进缓存。 */
export async function putFile(channel: string, req: FilePutReq): Promise<{ reply: FilePutReply; tree: SpaceTree }> {
  const reply = await api<FilePutReply>(fill(PATH_CHAT_SPACE, channel), {
    method: "PUT",
    body: JSON.stringify(req),
  });
  if (reply.entry) bodies.set(bodyKey(channel, req.level, req.path, reply.entry.sha), req.text);
  const tree = reply.changed || !trees.has(channel) ? await loadTree(channel) : trees.get(channel)!;
  return { reply, tree };
}

export async function deleteFile(channel: string, level: FileLevel, path: string, reason: string): Promise<SpaceTree> {
  await api<unknown>(fill(PATH_CHAT_SPACE, channel) + q({ level, path, reason }), { method: "DELETE" });
  return loadTree(channel);
}

/** 页面用: 打开时先画缓存再取一次; 写完由调用方 set 新树。 */
export function useSpaceTree(channel: string): {
  tree: SpaceTree | null;
  err: string | null;
  reload: () => void;
  set: (t: SpaceTree) => void;
} {
  const [tree, set] = useState<SpaceTree | null>(() => cachedTree(channel));
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(() => {
    setErr(null);
    void loadTree(channel)
      .then(set)
      .catch((e: Error) => setErr(e.message));
  }, [channel]);
  useEffect(reload, [reload]);
  return { tree, err, reload, set };
}
