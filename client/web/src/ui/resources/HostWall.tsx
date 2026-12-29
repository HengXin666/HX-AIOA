import type { HostCard } from "@hx-aioa/protocol";
import type { MouseEvent, ReactNode } from "react";
import type { HostLook } from "../../core/appearance";
import { HOST_POINT, type HostVals } from "./host-model";
import { HostLine } from "./HostLine";
import { HostTile } from "./HostTile";

// 主机墙 (#34257 按 dstatus 首页图重写, 切点 ui.res.hosts.look): 卡片网格 (默认, 一格至少 270px, 1440 宽四列) / 列表 (一台一行); 主机页与外观页的预览共用这一份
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
  const Item = look === "list" ? HostLine : HostTile;
  return (
    <div
      className={look === "list" ? "flex min-w-0 flex-col gap-2.5" : "grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(270px,1fr))]"}
      data-point={HOST_POINT.look}
      data-host-look={look}
    >
      {list.map((h) => (
        <Item key={h.subject} h={h} online={isOnline(h)} v={valuesOf(h)} href={hrefOf?.(h)} onMenu={onMenu?.(h)} extra={cardExtra?.(h)} />
      ))}
    </div>
  );
}
