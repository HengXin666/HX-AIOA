import { VirtualList } from "@hx/ui/ui/virtual-list";
import { CircleCheck, ListTodo } from "lucide-react";
import { useMemo, useState, type RefObject } from "react";
import type { Todo } from "../../core/todos";
import { KitBlock, KitFold, KitQuiet, KitRowGroup } from "../kit";
import { nextView } from "./model";
import { TodoLine, type LineOpts } from "./TodoLine";
import { TodoIndex, uid, type TodoNode } from "./tree";

// 行高估计 (KitRow sm + 一行小事实), 量到真高度后按 key 缓存
const ROW_PX = 52;
const OVERSCAN = 8;
// 折起的几段展开后在段内自己滚 (挂到外层滚动区会在挂上时把外层滚回顶部)
const FOLD_MAX_PX = 480;

function Rows({ rows, index, open, opts, now, scroller }: { rows: Todo[]; index: TodoIndex; open: (t: Todo) => void; opts: LineOpts; now: number; scroller?: RefObject<HTMLDivElement | null> }) {
  return (
    <KitRowGroup empty={false}>
      <VirtualList
        items={rows}
        getKey={uid}
        estimateSize={ROW_PX}
        overscan={OVERSCAN}
        scrollParent={scroller ?? "self"}
        style={scroller ? undefined : { maxHeight: FOLD_MAX_PX }}
        renderItem={(t) => {
          const [done, total] = index.progress(t);
          const above = index.parentOf(t);
          const n: TodoNode = { t, kids: [], done, total, ...(above ? { above } : {}) };
          return <TodoLine n={n} open={open} opts={opts} now={now} />;
        }}
      />
    </KitRowGroup>
  );
}

/**
 * 「接下来」(#1100, 学 NextTodo): 默认视图只画现在就能做的 (协议 todoFlow / nextOrder: 进行中在前, 再按重点, 截止近, 优先级, 解锁多, 创建早);
 * 在等前置的折成一行 "N 条在等前置", 挂起与已完成同样折起, 展开才画; 每段是 HX-UI VirtualList, 只挂视口附近的行。
 * 勾掉一条后它解锁的后续当场出现 (本地先算, 不等同步)。rows 是筛选后的 (含已完成), all 是全部待办 (认前置与上级)。
 */
export function TodoNext({ rows, all, open, opts, now }: { rows: Todo[]; all: Todo[]; open: (t: Todo) => void; opts: LineOpts; now: number }) {
  // 滚动区挂上后才给虚拟列表 (换了对象它才重新量)
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const scroller = useMemo(() => ({ current: el }), [el]);
  const v = useMemo(() => nextView(rows, all), [rows, all]);
  const index = useMemo(() => new TodoIndex(all), [all]);
  const line: LineOpts = { ...opts, flow: v.flow, byUid: v.byUid };
  return (
    <div ref={setEl} className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-3">
        <KitBlock title="接下来" icon={<ListTodo />} count={v.next.length} hint="现在就能做的: 进行中在前, 再按重点, 截止, 优先级, 解锁多少" className="h-auto">
          {v.next.length ? (
            el && <Rows rows={v.next} index={index} open={open} opts={line} now={now} scroller={scroller} />
          ) : (
            <KitQuiet icon={<CircleCheck />} tone="success" hint={v.blocked.length ? "下面这些在等前置, 前置做完会挪上来。" : undefined}>
              现在没有能做的待办。
            </KitQuiet>
          )}
        </KitBlock>
        {v.blocked.length > 0 && (
          <KitFold boxed title={`${v.blocked.length} 条在等前置`} summary="前置做完会自动挪到接下来">
            <Rows rows={v.blocked} index={index} open={open} opts={line} now={now} />
          </KitFold>
        )}
        {v.hold.length > 0 && (
          <KitFold boxed title={`${v.hold.length} 条挂起`} summary="挂起的不进接下来, 改回待进行才算">
            <Rows rows={v.hold} index={index} open={open} opts={line} now={now} />
          </KitFold>
        )}
        {v.done.length > 0 && (
          <KitFold boxed title={`已完成 ${v.done.length} 条`} summary="新完成的在前">
            <Rows rows={v.done} index={index} open={open} opts={line} now={now} />
          </KitFold>
        )}
      </div>
    </div>
  );
}
