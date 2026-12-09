import { Card, CardContent } from "@hx/ui/ui/card";
import type { ReactNode } from "react";

// 实体资料页头 (#535 entity-card): 账号, 工作区, 项目, 群, 发送者 / 成员, Agent 一律这一个件; 安卓 KitEntityHead 同名同参

export type KitEntitySize = "card" | "page";

/** 头像该画多大: 资料卡 (弹层, 抽屉) 与资料页 (群信息, 个人信息) 两档, 调用方按它给头像。 */
export const KIT_ENTITY_FACE: Record<KitEntitySize, "lg" | "xl"> = { card: "lg", page: "xl" };

/**
 * 头像 + 名字 + 次行 (+ 标签, 右侧动作)。头像是插槽: 调用方给 PersonAvatar / KitAvatar, 能换头像时套上头像件自己的更换控件。
 * page 自带卡片底, 放在资料页最上面; card 不带底, 放进 Popover / Sheet 顶部。onOpen 给了整块可点 (打开资料页)。
 */
export function KitEntityHead({
  avatar,
  name,
  sub,
  tags,
  action,
  size = "card",
  onOpen,
}: {
  avatar: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  tags?: ReactNode;
  action?: ReactNode;
  size?: KitEntitySize;
  onOpen?: () => void;
}) {
  const page = size === "page";
  const body = (
    <div data-entity-head={size} className={`flex min-w-0 items-center ${page ? "gap-4" : "gap-3"}`}>
      <span className="shrink-0">{avatar}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {onOpen ? (
          <span role="link" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === "Enter" && onOpen()} className={`cursor-pointer truncate font-semibold text-sem-text hover:underline ${page ? "text-lg" : "text-base"}`}>
            {name}
          </span>
        ) : (
          <span className={`truncate font-semibold text-sem-text ${page ? "text-lg" : "text-base"}`}>{name}</span>
        )}
        {sub && <span className="truncate text-xs text-sem-text-muted">{sub}</span>}
        {tags && <span className="flex min-w-0 flex-wrap items-center gap-1.5 pt-0.5">{tags}</span>}
      </div>
      {action && <span className="shrink-0">{action}</span>}
    </div>
  );
  if (!page) return body;
  return (
    <Card className="py-5">
      <CardContent className="px-5">{body}</CardContent>
    </Card>
  );
}
