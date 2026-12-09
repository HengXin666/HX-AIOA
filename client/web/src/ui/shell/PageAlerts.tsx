import { Button } from "@hx/ui/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
  ItemTrigger,
} from "@hx/ui/ui/item";
import { X } from "lucide-react";
import { useEffect } from "react";
import { kitToast } from "../kit/feedback";
import { useProjectBadges } from "../../core/notify";
import {
  BANNER_ID,
  BANNER_SHOW_MS,
  pageAlert,
  type Banner,
} from "../../core/page-alert";
import { setTitleCount } from "../../core/title";
import { KitAvatar } from "../kit";

const TITLE_KEY = "chat";

// 应用内横幅 (同安卓 MessageBanner): 头像 + 会话名 + 一行; 点了进会话, ✕ 或 4 秒后消失, 新的一条替换旧的
export function MessageBanner({ b }: { b: Banner }) {
  return (
    <Item
      variant="outline"
      className="w-[360px] bg-popover shadow-lg"
      data-page-banner={b.channel}
    >
      <ItemMedia>
        <KitAvatar face={{ kind: "chat", channel: b.channel, photo: b.avatar }} name={b.title} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          <ItemTrigger
            onClick={() => {
              kitToast.dismiss(BANNER_ID);
              pageAlert.open(b.channel);
            }}
          >
            {b.title}
          </ItemTrigger>
        </ItemTitle>
        <ItemDescription className="truncate">{b.body}</ItemDescription>
      </ItemContent>
      <ItemActions reveal="always">
        <Button
          size="icon"
          variant="ghost"
          aria-label="关闭"
          onClick={() => kitToast.dismiss(BANNER_ID)}
        >
          <X />
        </Button>
      </ItemActions>
    </Item>
  );
}

const showBanner = (b: Banner) =>
  kitToast.custom(() => <MessageBanner b={b} />, {
    id: BANNER_ID,
    duration: BANNER_SHOW_MS,
    position: "top-center",
  });

/** 挂在外壳里: 收消息帧弹提醒, 标签页标题带提醒数 (与侧栏 "消息" 角标同数)。 */
export function PageAlerts() {
  const badges = useProjectBadges();
  let alerts = 0;
  for (const b of badges.values()) alerts += b.alerts;
  useEffect(() => setTitleCount(TITLE_KEY, alerts), [alerts]);
  useEffect(() => () => setTitleCount(TITLE_KEY, 0), []);
  useEffect(() => {
    const off = pageAlert.attach();
    const offBanner = pageAlert.banners.on(showBanner);
    return () => {
      off();
      offBanner();
    };
  }, []);
  return null;
}
