import type { Core } from "../core";
import { MY_PROJECT_ID } from "./constants";

type Homes = Pick<Core, "chats" | "projects">;

// 每个群都在一个项目里 (用户 2026-12-05 "不应该有任何未分组或未归类"): 没放进项目的群收进内置 "我的项目"
function home(core: Homes, channels: readonly string[]): string[] {
  const store = core.projects;
  if (!store.project(MY_PROJECT_ID)) return [];
  let ord = store.nextPlaceOrd(MY_PROJECT_ID);
  return channels.filter((ch) => !store.placeOf(ch) && store.place(ch, MY_PROJECT_ID, ord) && ++ord > 0);
}

/** 回填: 现存没位置的群 (单聊, 账号通知群与删掉的除外) 收进我的项目; 可重跑, 返回收了哪些。 */
export function homeOrphans(core: Homes): string[] {
  const live = core.chats.chats().filter((m) => !m.deleted).map((m) => m.channel);
  const done = home(core, live);
  if (done.length) console.log("群归属回填: 我的项目收了", done.length, "个群");
  return done;
}

/** 这些群若还没有位置就收进我的项目, 推项目增量。 */
export function homeChats(core: Core, channels: readonly string[]): void {
  core.projectFeed.change({ projects: [MY_PROJECT_ID] }, () => home(core, channels));
}

/** 新建的群 (POST /chats 不带项目, 按名字自动建, 邮件群) 先落在我的项目, 带项目的随后挪走。 */
export function wireHomes(core: Core): void {
  core.chats.onNewGroup = (channel) => homeChats(core, [channel]);
}
