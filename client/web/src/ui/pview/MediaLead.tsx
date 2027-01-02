import type { ReactNode } from "react";
import { KIT_LEAD } from "../kit";

// 段首图 (#2625): 番剧详情, 声优页这类 [图, 资料, 简介] 的段排成左图右文, 图不再整宽留白; 容器窄于 36rem 时改上下排 (看容器不看屏幕, 侧栏里也对)

/** 媒体对象: 左边固定宽的图, 右边其余内容竖排。 */
export function MediaLead({ media, children }: { media: ReactNode; children: ReactNode }) {
  return (
    <div data-kit="media-lead" className="@container min-w-0">
      <div className={KIT_LEAD.row}>
        <div className={KIT_LEAD.media}>{media}</div>
        <div className={KIT_LEAD.body}>{children}</div>
      </div>
    </div>
  );
}
