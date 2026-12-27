// 通用的权限继承合成 (#2127, 设计 #1834 v2): 一组按层排好的键值, 近的层覆盖远的层, 远层锁定的键下层只读
// 不写死在共享上下文里: 以后网盘授权, 工作区映射, 提示词覆盖都可用同一套层序与合成规则

// 层序从远到近: 项目 > 域 > 群 > 工作区 > 个人 (同 mapping.ts 群 > 域 > 项目 近的覆盖远的, 再往下多两层)
export const INHERIT_LEVELS = ["project", "domain", "room", "workspace", "self"] as const;
export type InheritLevel = (typeof INHERIT_LEVELS)[number];
export const INHERIT_LEVEL_LABEL: Record<InheritLevel, string> = { project: "项目", domain: "域", room: "群", workspace: "工作区", self: "个人" };
export const inheritRank = (l: InheritLevel): number => INHERIT_LEVELS.indexOf(l);

export type InheritEntry<V> = { key: string; value: V; locked?: boolean };
export type InheritLayer<V> = { level: InheritLevel; rev: number; entries: InheritEntry<V>[] };
// 合成后的一项: 生效值来自哪层哪版; blocked 是想改它却被远层锁定挡住的近层
export type InheritResolved<V> = { key: string; value: V; level: InheritLevel; rev: number; locked: boolean; blocked: InheritLevel[] };

const ordered = <V>(layers: readonly InheritLayer<V>[]): InheritLayer<V>[] => [...layers].sort((a, b) => inheritRank(a.level) - inheritRank(b.level));

/** 合成: 键按第一次出现的位置排 (远层的在前), 值取最近的层; 远层锁了的键不让近层覆盖, 记进 blocked。 */
export function inheritCompose<V>(layers: readonly InheritLayer<V>[]): InheritResolved<V>[] {
  const out = new Map<string, InheritResolved<V>>();
  for (const layer of ordered(layers)) {
    for (const e of layer.entries) {
      const cur = out.get(e.key);
      if (cur?.locked) {
        if (!cur.blocked.includes(layer.level)) cur.blocked.push(layer.level);
        continue;
      }
      out.set(e.key, { key: e.key, value: e.value, level: layer.level, rev: layer.rev, locked: Boolean(e.locked), blocked: cur?.blocked ?? [] });
    }
  }
  return [...out.values()];
}

/** 某层保存前的检查: 它想写的键里, 被更远层锁定的 (键 → 锁它的层); 空表示都能写。 */
export function inheritLockedFor<V>(layers: readonly InheritLayer<V>[], level: InheritLevel, keys: readonly string[]): Map<string, InheritLevel> {
  const locks = new Map<string, InheritLevel>();
  for (const layer of ordered(layers)) {
    if (inheritRank(layer.level) >= inheritRank(level)) break;
    for (const e of layer.entries) if (e.locked && !locks.has(e.key)) locks.set(e.key, layer.level);
  }
  return new Map(keys.flatMap((k) => (locks.has(k) ? [[k, locks.get(k)!] as const] : [])));
}
