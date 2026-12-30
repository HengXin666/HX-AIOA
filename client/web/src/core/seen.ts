import { NEED_ME_ID_PREFIX, NEED_ME_TRIAGE_SETTING, PATH_SETTINGS, needMeTriageWith, parseNeedMeTriage, type NeedMeTriage } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, currentUser } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

// 总览里看过或划掉的条目 (对照安卓 SeenStore.kt): 本机记 id 与时间打底, 同时写进服务端分诊 (#2426, 设置键 needMeTriage), 一端处理掉另一端经 settings 帧同步消失
const KEY = "aioa.overview.seen";
const KEEP = 400;
const PUSH_DELAY_MS = 800;
const eid = (id: string) => `${NEED_ME_ID_PREFIX.event}${id}`;

class SeenStore {
  readonly changed = new Emitter<void>();
  version = 0;
  private map: Record<string, number> = load();
  private triage: NeedMeTriage = {};
  private started = false;
  private queued: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  has(id: string): boolean {
    this.start();
    return id in this.map || this.triage[eid(id)]?.act === "done";
  }

  mark(ids: string[]): void {
    if (!ids.length) return;
    const now = Date.now();
    for (const id of ids) this.map[id] = now;
    const keys = Object.keys(this.map);
    if (keys.length > KEEP) {
      for (const k of keys.sort((a, b) => this.map[a]! - this.map[b]!).slice(0, keys.length - KEEP)) delete this.map[k];
    }
    localStorage.setItem(KEY, JSON.stringify(this.map));
    this.queued.push(...ids);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.push(), PUSH_DELAY_MS);
    this.bump();
  }

  private async push(): Promise<void> {
    const ids = this.queued.splice(0);
    if (!ids.length || !currentUser()) return;
    const now = Date.now();
    const next = ids.reduce((t, id) => needMeTriageWith(t, eid(id), "done", now), this.triage);
    this.triage = next;
    await api(PATH_SETTINGS, { method: "PATCH", body: JSON.stringify({ [NEED_ME_TRIAGE_SETTING]: next }) }).catch(() => undefined);
  }

  private start(): void {
    if (this.started || !currentUser()) return;
    this.started = true;
    void api<{ settings?: Record<string, unknown> }>(PATH_SETTINGS).then(
      (r) => this.adopt(r?.settings ?? {}),
      () => undefined,
    );
    link.frames.on((f) => {
      if (f.t === "settings" && f.settings && typeof f.settings === "object") this.adopt(f.settings as Record<string, unknown>);
    });
  }

  private adopt(settings: Record<string, unknown>): void {
    if (!(NEED_ME_TRIAGE_SETTING in settings)) return;
    const r = parseNeedMeTriage(settings[NEED_ME_TRIAGE_SETTING]);
    if (!r.ok) return;
    this.triage = r.value;
    this.bump();
  }

  private bump(): void {
    this.version += 1;
    this.changed.emit();
  }
}

function load(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export const seen = new SeenStore();
export const useSeen = () => useSyncExternalStore((fn) => seen.changed.on(fn), () => seen.version);
