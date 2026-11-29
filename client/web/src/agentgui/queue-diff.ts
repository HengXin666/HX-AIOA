// 排队的函数式更新 -> 探针操作 (#193): 按对象身份认出原有条目, 删除 / 调序 / 追加
export type QueueOp = { m: "queue/remove"; id: string } | { m: "queue/move"; id: string; index: number } | { m: "queue/add"; blocks: unknown[] };

export function queueOps<T extends object>(cur: readonly { id: string; blocks: T }[], next: readonly T[]): QueueOp[] {
  const idOf = new Map<T, string>(cur.map((x) => [x.blocks, x.id]));
  const kept: string[] = [];
  const adds: T[] = [];
  for (const b of next) {
    const id = idOf.get(b);
    if (id === undefined) adds.push(b);
    else if (!kept.includes(id)) kept.push(id);
  }
  const ops: QueueOp[] = cur.filter((x) => !kept.includes(x.id)).map((x) => ({ m: "queue/remove", id: x.id }));
  // 保留的条目按新顺序逐个挪到位
  const sim = cur.map((x) => x.id).filter((id) => kept.includes(id));
  kept.forEach((id, i) => {
    if (sim[i] === id) return;
    sim.splice(sim.indexOf(id), 1);
    sim.splice(i, 0, id);
    ops.push({ m: "queue/move", id, index: i });
  });
  // 新条目只能追加在队尾 (界面只会在队尾加)
  for (const b of adds) ops.push({ m: "queue/add", blocks: b as unknown as unknown[] });
  return ops;
}
