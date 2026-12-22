import { Button } from "@hx/ui/ui/button";
import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { KitNotice } from "../../kit";
import { NavLink } from "../../../app/nav-link";

// 详情页的小部件: 提示条 (转给 KitNotice), 操作按钮

export function Note({ children }: { children: ReactNode }) {
  return (
    <KitNotice tone="muted" icon={<Info />}>
      {children}
    </KitNotice>
  );
}

export function Act({
  icon,
  children,
  onClick,
  disabled,
  danger,
  href,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  // 去别的页面时给站内地址, 按钮是链接 (中键新标签页, #856)
  href?: string;
}) {
  if (href)
    return (
      <Button size="sm" variant="outline" asChild className="self-start">
        <NavLink href={href}>
          {icon}
          {children}
        </NavLink>
      </Button>
    );
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
      className={`self-start ${danger ? "text-destructive" : ""}`}
    >
      {icon}
      {children}
    </Button>
  );
}
