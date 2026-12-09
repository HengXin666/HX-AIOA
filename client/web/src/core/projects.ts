import { DM_PROJECT_ID, parseProjectStars, type ProjectsFrame, type ProjectsView } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { kitToast } from "../ui/kit/feedback";
import { api, currentUser } from "./auth";
import { cacheGet, cachePut } from "./cache";
import { Emitter } from "./emitter";
import { link } from "./link";
import { CACHE_PROJECTS, PATH_PROJECTS, PATH_STARS, PROJECTS_FRAME, STORAGE_PROJECT } from "./projects-const";
import { applyProjects, EMPTY_PROJECTS, parseProjectsFrame, parseProjectsView, parseStars, resolveCurrent, starredProjects } from "./projects-model";

// 项目模型 (#259) 的客户端状态: 只认服务端下发的 ProjectsView, 权限布尔照搬, 不自己推算
export * from "./projects-model";

export type ProjectsSnapshot = { view: ProjectsView; loaded: boolean; current: string; version: number };

class ProjectsStore {
  readonly changed = new Emitter<void>();
  private snap: ProjectsSnapshot = { view: EMPTY_PROJECTS, loaded: false, current: DM_PROJECT_ID, version: 0 };
  private uid = "";
  private wanted: string | null = null;

  snapshot = (): ProjectsSnapshot => this.snap;

  attach(): () => void {
    this.uid = currentUser()?.id ?? "";
    this.wanted = localStorage.getItem(STORAGE_PROJECT + this.uid);
    void this.restore();
    void this.reload().catch(() => undefined);
    const off = link.frames.on((f) => {
      const frame = parseProjectsFrame(f);
      if (frame) this.receive(frame);
    });
    return () => {
      off();
      this.uid = "";
      this.publish(EMPTY_PROJECTS, false);
    };
  }

  /** 收一帧 (连接与假数据都走这里)。 */
  receive(f: ProjectsFrame): void {
    this.publish(applyProjects(this.snap.view, f), this.snap.loaded || f.full !== undefined);
    this.save();
  }

  async reload(): Promise<void> {
    const view = parseProjectsView(await api<unknown>(PATH_PROJECTS));
    if (view) this.receive({ t: PROJECTS_FRAME, full: view });
  }

  /** 进入一个项目 (含私聊与未归类), 记在本机。 */
  enter(id: string): void {
    this.wanted = id;
    if (this.uid) localStorage.setItem(STORAGE_PROJECT + this.uid, id);
    this.publish(this.snap.view, this.snap.loaded);
  }

  /** 星标只收项目; 整份覆盖, 本地先改, 失败回滚。 */
  async setStarred(projectIds: readonly string[]): Promise<void> {
    const next = parseProjectStars(projectIds.map((id) => ({ k: "project", id })));
    if (typeof next === "string") return void kitToast.error(next);
    const prev = this.snap.view;
    this.publish({ ...prev, stars: next }, this.snap.loaded);
    try {
      const r = await api<{ stars?: unknown }>(PATH_STARS, { method: "PUT", body: JSON.stringify({ stars: next }) });
      const got = parseStars(r?.stars);
      if (got) this.publish({ ...this.snap.view, stars: got }, this.snap.loaded);
      this.save();
    } catch (e) {
      this.publish({ ...this.snap.view, stars: prev.stars }, this.snap.loaded);
      kitToast.error(e instanceof Error ? e.message : String(e));
    }
  }

  toggleStar(projectId: string): Promise<void> {
    const on = starredProjects(this.snap.view);
    return this.setStarred(on.has(projectId) ? [...on].filter((x) => x !== projectId) : [...on, projectId]);
  }

  private publish(view: ProjectsView, loaded: boolean): void {
    this.snap = { view, loaded, current: resolveCurrent(view, this.wanted), version: this.snap.version + 1 };
    this.changed.emit();
  }

  // 离线先画上次的整份, 网络或帧到了再换
  private async restore(): Promise<void> {
    if (!this.uid) return;
    const view = parseProjectsView(await cacheGet<unknown>(`u:${this.uid}:${CACHE_PROJECTS}`));
    if (view && !this.snap.loaded) this.publish(view, true);
  }

  private save(): void {
    if (this.uid) void cachePut(`u:${this.uid}:${CACHE_PROJECTS}`, this.snap.view);
  }
}

export const projects = new ProjectsStore();
export const useProjects = (): ProjectsSnapshot => useSyncExternalStore((fn) => projects.changed.on(fn), projects.snapshot);
