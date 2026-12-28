import { MAIL_CHANNEL, type SpaceWithState } from "@hx-aioa/protocol";
import { lazy, Suspense } from "react";
import { useLayout } from "../../../app/hooks";
import { KitLoading } from "../../kit";

const MailView = lazy(() => import("./MailView"));

// 邮件插件空间整页 (#2284, 原生页 mail.space): 同一个邮件视图, 数据与刷新仍跟着邮件群 (聚合卡, 推送, 未读的载体)
export function MailSpace(_: { space: SpaceWithState }) {
  const layout = useLayout();
  return (
    <Suspense fallback={<KitLoading />}>
      <MailView channel={MAIL_CHANNEL} layout={layout === "wide" ? "wide" : "narrow"} back={null} />
    </Suspense>
  );
}
