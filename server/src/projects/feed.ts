import { PROJECT_STARS_KEY_PREFIX, type ProjectStars, type ProjectsDeltaFrame, type ProjectsFullFrame } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { sendFrame } from "../sockets";
import { FEED_DEBOUNCE_MS, PROJECTS_FRAME } from "./constants";
import { partialView, projectsView, starsView } from "./view";

export type StarKv = { get<T>(key: string): Promise<T | undefined>; put<T>(key: string, value: T): Promise<void> };
// 项目: 改之前我看不看得到 (看得到的才会收到 remove); 工作区所有人都看得到
type Pending = { projects: Map<string, boolean>; workspaces: Set<string>; stars: boolean };
export type Change = { projects?: Iterable<string | null | undefined>; workspaces?: Iterable<string>; users?: Iterable<string> };

/** projects 帧 (#259): 连上推整份, 之后按项目增量, 只发给受影响且在线的人, 同一人的变化合并成一帧。 */
export class ProjectFeed {
  private readonly pending = new Map<string, Pending>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly core: () => Core,
    private readonly kv: StarKv,
    private readonly delay = FEED_DEBOUNCE_MS,
  ) {}

  async stars(uid: string): Promise<ProjectStars> {
    return (await this.kv.get<ProjectStars>(PROJECT_STARS_KEY_PREFIX + uid)) ?? [];
  }

  async setStars(uid: string, stars: ProjectStars): Promise<void> {
    await this.kv.put(PROJECT_STARS_KEY_PREFIX + uid, stars);
    this.slot(uid).stars = true;
    this.schedule();
  }

  async sendFull(ws: WebSocket, uid: string): Promise<void> {
    sendFrame(ws, { t: PROJECTS_FRAME, full: await projectsView(this.core(), uid) } satisfies ProjectsFullFrame);
  }

  /** 在 mutate 前记下在线的人 (或只记 users) 能不能看到这些项目, 改完后合并推送。 */
  change<T>(what: Change, mutate: () => T): T {
    const core = this.core();
    const projects = [...new Set([...(what.projects ?? [])].filter((p): p is string => !!p))];
    const workspaces = [...(what.workspaces ?? [])];
    const online = new Set([core.users.ownerId(), ...core.sockets.uids()]);
    const users = what.users ? [...what.users].filter((u) => online.has(u)) : [...online];
    for (const uid of users) {
      const s = this.slot(uid);
      for (const p of projects) if (!s.projects.has(p)) s.projects.set(p, core.projects.canSee(uid, p));
      for (const w of workspaces) s.workspaces.add(w);
    }
    const out = mutate();
    if (users.length && (projects.length || workspaces.length)) this.schedule();
    return out;
  }

  /** 立即发出积压的增量 (定时器到点, 或单测)。 */
  async flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const core = this.core();
    const batch = [...this.pending];
    this.pending.clear();
    for (const [uid, s] of batch) {
      const now = partialView(core, uid, s.workspaces, s.projects.keys());
      const shown = new Set(now.projects.map((p) => p.id));
      const gone = [...s.workspaces].filter((w) => !now.workspaces.some((x) => x.id === w));
      const lost = [...s.projects].filter(([id, was]) => was && !shown.has(id)).map(([id]) => id);
      const frame: ProjectsDeltaFrame = { t: PROJECTS_FRAME };
      if (now.workspaces.length || now.projects.length) frame.upsert = { ...(now.workspaces.length ? { workspaces: now.workspaces } : {}), ...(now.projects.length ? { projects: now.projects } : {}) };
      if (gone.length || lost.length) frame.remove = { ...(gone.length ? { workspaces: gone } : {}), ...(lost.length ? { projects: lost } : {}) };
      if (s.stars) frame.stars = await starsView(core, uid);
      if (frame.upsert || frame.remove || frame.stars) core.sockets.toUser(uid, core.users.ownerId(), frame);
    }
  }

  private slot(uid: string): Pending {
    let s = this.pending.get(uid);
    if (!s) this.pending.set(uid, (s = { projects: new Map(), workspaces: new Set(), stars: false }));
    return s;
  }

  private schedule(): void {
    this.timer ??= setTimeout(() => void this.flush().catch((e) => console.error("推送项目帧失败:", e)), this.delay);
  }
}
