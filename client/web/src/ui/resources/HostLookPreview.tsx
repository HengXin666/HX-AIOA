import { useLayoutEffect, useRef, useState } from "react";
import type { HostLook } from "../../core/appearance";
import { HOST_POINT } from "./host-model";
import { HOST_SAMPLES, valsOf } from "./host-parts";
import { HostWall } from "./HostWall";

// 外观 → 主机墙样式 的实时预览: 用两台示例主机 (一台正常, 一台磁盘吃紧) 按主机页的宽度原样画选中的排法, 再整体缩到设置栏宽; 只看不点 (切点 ui.res.hosts.look)
// 每种排法按这个宽度画 (行一列, 卡片两列, 表格整表), 设置栏比它窄时等比缩小
const NATURAL: Record<HostLook, number> = { rows: 800, card: 720, table: 960 };

export function HostLookPreview({ look }: { look: HostLook }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const zoom = width ? Math.min(1, width / NATURAL[look]) : 1;
  return (
    <div className="rounded-lg border border-dashed border-border bg-background p-3" data-point={HOST_POINT.look} aria-label="主机墙预览">
      <div ref={box} className="pointer-events-none select-none overflow-hidden" inert>
        <div style={{ width: NATURAL[look], zoom }}>
          <HostWall look={look} list={HOST_SAMPLES} isOnline={() => true} valuesOf={valsOf} />
        </div>
      </div>
    </div>
  );
}
