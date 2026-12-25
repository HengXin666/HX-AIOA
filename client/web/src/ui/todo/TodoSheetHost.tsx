import { todoItemOfHref } from "@hx-aioa/protocol";
import { useEffect } from "react";
import { onGo } from "../../core/pview";
import { useTodoDetail } from "./actions";

/**
 * 插件界面动作回的待办详情地址 (精简列表, 重点卡, 消息下挂的待办, 接下来点行或新建, #1311) 就地开详情抽屉, 同看板点行 (切点 ui.todo.flow.open);
 * 别的地址照常跳转。外壳挂一个。
 */
export function TodoSheetHost() {
  const [, , detail, show] = useTodoDetail();
  useEffect(
    () =>
      onGo((href) => {
        const r = todoItemOfHref(href);
        if (r) show(r);
        return Boolean(r);
      }),
    [show],
  );
  return <>{detail}</>;
}
