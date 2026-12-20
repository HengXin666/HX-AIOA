import { parseReleaseFile, RELEASE_NOTES_URL } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { Emitter } from "./emitter";
import { latestAt, markSeen, notesDue, releaseNotes, seenFromLegacy, type ReleaseNote, type ReleaseNotes, type ReleaseSeen } from "./release-notes-model";

// 更新说明 (#787, 切点 web.update.notes): 打开时取一次部署生成的 /release-notes.json (静态资源, 不进 Worker), 有没看过的就弹 (notesDue),
// 关掉记下已看到 (存本机), 侧栏 更新动态 标版本号并进独立的更新页 (#/updates) 随时再看
const STORAGE_SEEN = "aioa.notes.seen";
// #796 的弹窗记的是看过的最大 PR 号, 第一次读时搬过来
const LEGACY_SEEN = "hx-notes-seen";
const EMPTY: ReleaseNotes = { notes: [] };

async function fetchNotes(): Promise<ReleaseNotes> {
  try {
    const r = await fetch(RELEASE_NOTES_URL, { cache: "no-cache" });
    return r.ok ? releaseNotes(parseReleaseFile(await r.json())) : EMPTY;
  } catch {
    return EMPTY;
  }
}

let source: () => Promise<ReleaseNotes> = fetchNotes;
let cached: Promise<ReleaseNotes> | null = null;
/** 截图自检换一份假数据 (settings.harness), 应用里不调。 */
export function primeNotes(data: ReleaseNotes): void {
  source = () => Promise.resolve(data);
  cached = null;
}
export const loadNotes = (): Promise<ReleaseNotes> => (cached ??= source());

function readSeen(data: ReleaseNotes): ReleaseSeen | null {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_SEEN) ?? "null") as ReleaseSeen | null;
    if (v && typeof v.at === "number") return v;
    const legacy = localStorage.getItem(LEGACY_SEEN);
    return legacy === null ? null : seenFromLegacy(data, Number(legacy));
  } catch {
    return null;
  }
}
function writeSeen(s: ReleaseSeen): void {
  localStorage.setItem(STORAGE_SEEN, JSON.stringify(s));
  localStorage.removeItem(LEGACY_SEEN);
}

// 没看过的更新: 侧栏 "更新动态" 上标最新的版本号; popup 是打开时的弹窗 (同 Multica: 弹窗关掉或打开更新页都算看过)
export type NotesState = { unread: ReleaseNote[]; popup: boolean };
const notesState = new Emitter<NotesState>();
let state: NotesState = { unread: [], popup: false };
const set = (s: NotesState): void => notesState.emit((state = s));

/** 启动后查一次: 有没看过的就弹; 不用弹 (第一次用, 没有新的) 直接记下最新的。popup 为假只标侧栏 (截图看入口)。 */
export async function checkNotes(popup = true): Promise<void> {
  const data = await loadNotes();
  const seen = readSeen(data);
  const due = notesDue(data, seen);
  if (due.length) set({ unread: due, popup });
  else if (data.notes.length) writeSeen(markSeen(seen, latestAt(data)));
}

/** 看过了 (弹窗任何一种关法, 或打开更新页): 记下已看到, 更新页里这批标 新。 */
export async function seeNotes(): Promise<void> {
  const data = await loadNotes();
  if (data.notes.length) writeSeen(markSeen(readSeen(data), latestAt(data)));
  if (state.unread.length || state.popup) set({ unread: [], popup: false });
}

export function useNotesState(): NotesState {
  const [v, setV] = useState(state);
  useEffect(() => notesState.on(setV), []);
  return v;
}

/** 更新页: 全部更新说明与打开这页之前的已看到 (data 为 null = 还在取)。 */
export function useReleaseNotes(): { data: ReleaseNotes | null; seen: ReleaseSeen | null } {
  const [v, setV] = useState<{ data: ReleaseNotes | null; seen: ReleaseSeen | null }>({ data: null, seen: null });
  useEffect(() => {
    let on = true;
    void loadNotes().then((data) => on && setV({ data, seen: readSeen(data) }));
    return () => void (on = false);
  }, []);
  return v;
}
