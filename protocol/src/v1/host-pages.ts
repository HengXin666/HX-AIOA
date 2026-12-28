import type { ChatView } from "./mail";
import type { SlotId } from "./ui-slots";

// 宿主原生页登记表 (#1359): 插件在 contributes.mounts 里写 host 声明 "在插槽 X 放宿主的原生页 Y", 宿主只按这张表画;
// 路由段, homeTabs id, 只给主人都在这里, 插件只给标题与顺序。core: 宿主自己的条目, 插件不能声明
export const HOSTS_PLUGIN = "hengxin666.hosts";
export const DRIVE_PLUGIN = "hengxin666.drive";

// 插件自己的空间 (清单 widgets 落成的) 的 id 前缀, 与服务端 RESERVED_SPACE_PREFIX 一致; space.page / space.action 只挂在这里
export const WIDGET_SPACE_PREFIX = "widgets:";
export const widgetSpaceOf = (plugin: string): string => `${WIDGET_SPACE_PREFIX}${plugin}`;

export type HostPageDef = {
  slot: SlotId;
  // res.nav: 资源下的路由段 (#/res/<path>) 与账号设置 homeTabs 里的页面 id
  path?: string;
  navId?: string;
  owner?: true;
  core?: true;
  // space.page: 这页接管该 view 的群 (群只当推送与未读的载体), 新端不在聊天列表列它, 打开它改去插件空间
  chatView?: ChatView;
};

export const HOST_PAGES = {
  "res.hosts": { slot: "res.nav", path: "hosts", navId: "#hosts" },
  "res.cf": { slot: "res.nav", path: "cf", navId: "#cf", owner: true, core: true },
  "res.gh": { slot: "res.nav", path: "gh", navId: "#github" },
  "res.drive": { slot: "res.nav", path: "drive", navId: "#drive" },
  "res.term": { slot: "res.nav", path: "term", navId: "#term", owner: true },
  "res.docker": { slot: "res.nav", path: "docker", navId: "#docker", owner: true },
  "cloud-agent.space": { slot: "space.page" },
  "mail.space": { slot: "space.page", chatView: "mail" },
  "dispatch.stats": { slot: "space.action" },
  "dispatch.fails": { slot: "space.action" },
  "receipt.stats": { slot: "space.action" },
} as const satisfies Record<string, HostPageDef>;
export type HostPageId = keyof typeof HOST_PAGES;
export const HOST_PAGE_IDS = Object.keys(HOST_PAGES) as HostPageId[];
export const isHostPageId = (v: unknown): v is HostPageId => typeof v === "string" && Object.hasOwn(HOST_PAGES, v);
export const hostPageDef = (h: HostPageId): HostPageDef => HOST_PAGES[h];
/** 接管某 view 的群的原生页; 没有返回 undefined。 */
export const hostOfChatView = (view: string | undefined): HostPageId | undefined =>
  view ? HOST_PAGE_IDS.find((h) => (HOST_PAGES[h] as HostPageDef).chatView === view) : undefined;
/** 某插槽能放的原生页 id (端上组件表按它 satisfies, 漏登记编译报错)。 */
export type HostPageIn<S extends SlotId> = { [K in HostPageId]: (typeof HOST_PAGES)[K]["slot"] extends S ? K : never }[HostPageId];
