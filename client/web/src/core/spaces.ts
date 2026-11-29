import { PATH_SPACES, QUERY_CLIENT, QUERY_CLIENT_BUILD, type SpaceWithState } from "@hx-aioa/protocol";
import { useSyncExternalStore } from "react";
import { api, authChanged } from "./auth";
import { Emitter } from "./emitter";
import { link } from "./link";

// 工作台 (对照安卓 SpacesState 的空间部分, #170): 插件声明的空间是它在各端的入口 (贡献点), 侧栏按它画, 不写死某个插件;
// 服务端按端裁剪, 不支持 Web 的插件不会下发。连上时 welcome 后逐个推 space_update, 这里再用 HTTP 补一次全量
class SpaceStore {
  readonly changed = new Emitter<void>();
  version = 0;
  private map = new Map<string, SpaceWithState>();
  private list: SpaceWithState[] = [];

  attach(): () => void {
    const offFrames = link.frames.on((f) => {
      if (f.t !== "space_update" || typeof f.id !== "string") return;
      const sp = f.space as SpaceWithState | undefined;
      if (f.deleted || !sp) this.map.delete(f.id);
      else this.map.set(f.id, { ...sp, state: sp.state ?? this.map.get(f.id)?.state ?? {} });
      this.rebuild();
    });
    const offAuth = authChanged.on((u) => {
      if (u) return;
      this.map.clear();
      this.rebuild();
    });
    void this.pull();
    return () => {
      offFrames();
      offAuth();
    };
  }

  async pull(): Promise<void> {
    try {
      const r = await api<{ spaces: SpaceWithState[] }>(`${PATH_SPACES}?${QUERY_CLIENT}=web&${QUERY_CLIENT_BUILD}=${__WEB_BUILD__.web}`);
      this.map = new Map(r.spaces.map((s) => [s.id, s]));
      this.rebuild();
    } catch {
      // 子号没有工作台接口, 没有就不画
    }
  }

  all(): SpaceWithState[] {
    return this.list;
  }

  get(id: string): SpaceWithState | undefined {
    return this.map.get(id);
  }

  private rebuild(): void {
    this.list = [...this.map.values()].sort((a, b) => a.title.localeCompare(b.title));
    this.version++;
    this.changed.emit();
  }
}

export const spaces = new SpaceStore();

/** 侧栏要画的工作台: 没隐藏, 置顶了或声明了 primary 标签的。 */
export function useNavSpaces(): SpaceWithState[] {
  useSyncExternalStore((fn) => spaces.changed.on(fn), () => spaces.version);
  return spaces.all().filter((s) => !s.state?.hidden && (s.state?.pinned || s.tab === "primary"));
}

export function useSpace(id: string): SpaceWithState | undefined {
  useSyncExternalStore((fn) => spaces.changed.on(fn), () => spaces.version);
  return spaces.get(id);
}
