import {
  NOTIFY_ALL_SETTING,
  PATH_AVATAR,
  PATH_CHATS,
  PATH_FAVORITES,
  PATH_SETTINGS,
  dmChannel,
  type Envelope,
} from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { link as hashOf } from "../../app/router";
import { chats } from "../../core/chats";
import { link } from "../../core/link";
import { PATH_PROJECTS } from "../../core/projects-const";
import { projects } from "../../core/projects";
import {
  MOCK_CHATS,
  MOCK_ME,
  MOCK_PROJECTS,
  MOCK_USERS,
} from "../../core/projects-mock";
import { Conversation } from "../Conversation";
import { mockApi, mockAvatar, mockSignIn } from "../dev/harness";
import { PageAlerts } from "./PageAlerts";

// ?mock=page-alert (#416): 正在看 1101, 别的会话来消息: 私聊 (提醒), 1102 @我 (提醒, 横幅换成这条), 1103 没 @ 我 (不提醒); 标题带 (2)
const CH = "1101";
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const STEP_MS = 700;
const ME = MOCK_USERS[0]!;

mockApi(ME, (path) => {
  if (path === PATH_CHATS) return { chats: MOCK_CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS)
    return { settings: { [NOTIFY_ALL_SETTING]: false } };
  if (path === PATH_FAVORITES) return { favorites: [] };
  if (path.startsWith(AVATAR_BASE))
    return mockAvatar(decodeURIComponent(path.slice(AVATAR_BASE.length)));
  if (path.endsWith("/messages")) return { messages: [], head: 0 };
  if (path.endsWith("/members")) return { members: [] };
  return undefined;
});

let seq = 100;
const ev = (
  channel: string,
  by: string,
  title: string,
  mentions?: string[],
): Envelope => {
  const u = MOCK_USERS.find((x) => x.id === by)!;
  seq++;
  return {
    id: `pa${seq}`,
    seq,
    ts: Date.now(),
    kind: "event",
    channel,
    priority: "happening",
    by,
    source: { type: "user", id: `user:${by}`, name: u.display },
    data: { title, severity: "info" },
    ...(mentions ? { mentions } : {}),
  } as Envelope;
};
const INCOMING: Envelope[] = [
  ev(dmChannel(MOCK_ME, "u_xh"), "u_xh", "在吗? 晚上一起对一下发版清单"),
  ev("1103", "u_aj", "服务端今天的部署窗口改到 21:00"),
  ev(
    "1102",
    "u_xm",
    "@恒心 安卓端 #416 的横幅样式帮忙看一眼, 和 Web 对齐一下",
    [MOCK_ME],
  ),
];

export default function PageAlertHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    location.hash = hashOf("chat", CH);
    void mockSignIn().then(async () => {
      chats.attach();
      projects.attach();
      await chats.loadChats();
      setReady(true);
      INCOMING.forEach((e, i) =>
        setTimeout(
          () => link.frames.emit({ t: "ev", ev: { ...e, ts: Date.now() } }),
          STEP_MS * (i + 1),
        ),
      );
    });
  }, []);
  return (
    <div className="h-screen w-full bg-background">
      {ready && (
        <>
          <PageAlerts />
          <Conversation
            channel={CH}
            narrow={false}
            pane={false}
            onPane={() => undefined}
          />
        </>
      )}
    </div>
  );
}
