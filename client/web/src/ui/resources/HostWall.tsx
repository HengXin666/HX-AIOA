import type { HostCard } from "@hx-aioa/protocol";
import type { MouseEvent, ReactNode } from "react";
import type { HostLook } from "../../core/appearance";
import { HOST_POINT, type HostVals } from "./host-model";
import { HostRow } from "./HostRow";
import { HostTable } from "./HostTable";
import { ProbeCard } from "./ProbeCard";

// 主机墙按外观 → 主机墙样式 排: 行 (默认) / 卡片 / 表格 (切点 ui.res.hosts.look); 主机页与外观页的预览共用这一份
export type WallProps = {
  look: HostLook;
  list: HostCard[];
  isOnline: (h: HostCard) => boolean;
  valuesOf: (h: HostCard) => HostVals;
  hrefOf?: (h: HostCard) => string;
  onMenu?: (h: HostCard) => (e: MouseEvent) => void;
  cardExtra?: (h: HostCard) => ReactNode;
};

export function HostWall({ look, list, isOnline, valuesOf, hrefOf, onMenu, cardExtra }: WallProps) {
  if (look === "table") return <HostTable list={list} isOnline={isOnline} valuesOf={valuesOf} hrefOf={hrefOf} onMenu={onMenu} />;
  // 行: 容器宽到 1280 (两列各 632 + 间距) 才排两列, 窄于它一台一整行
  if (look === "rows")
    return (
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(632px,1fr))]" data-point={HOST_POINT.look} data-host-look={look}>
        {list.map((h) => (
          <HostRow key={h.subject} h={h} online={isOnline(h)} v={valuesOf(h)} href={hrefOf?.(h)} onMenu={onMenu?.(h)} />
        ))}
      </div>
    );
  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(340px,1fr))]" data-point={HOST_POINT.look} data-host-look={look}>
      {list.map((h) => (
        <div key={h.subject} className="contents" data-point={HOST_POINT.card} onContextMenu={onMenu?.(h)}>
          <ProbeCard h={h} online={isOnline(h)} href={hrefOf?.(h)} extra={cardExtra?.(h)} />
        </div>
      ))}
    </div>
  );
}
