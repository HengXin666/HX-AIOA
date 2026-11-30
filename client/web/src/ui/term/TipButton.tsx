import { Button } from "@hx/ui/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@hx/ui/ui/tooltip";
import type { ComponentProps, ReactNode } from "react";

// 终端页的图标按钮 (#206): 悬浮说明用 HX-UI 的 Tooltip, 不用浏览器原生 title; tip 同时作为读屏的名字
export function TipButton({ tip, side = "bottom", children, ...props }: Omit<ComponentProps<typeof Button>, "title"> & { tip: ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={typeof tip === "string" ? tip : undefined} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={side}>{tip}</TooltipContent>
    </Tooltip>
  );
}
