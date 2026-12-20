import { chatRepo, sameRepo, type ChatMeta, type MappingPlace, type MappingScope, type RepoRef } from "@hx-aioa/protocol";
import { syncChat } from "../chat-sync";
import type { Core } from "../core";
import { domainOf } from "../ctx/access";
import { run } from "../ctx/grant-points";

// 群 / 项目继承的 Git 仓库 (#845): 切点 repo.inherit 算, 结果落成只读的 repoInherit, 只在映射或群的位置变了时重算, 读路径不多打 hxoad 不多读行

/** 切点 repo.inherit: core: 不给 (内核不点名插件, hxoa 插件按映射给)。 */
export const inheritRepo = (core: Core, place: MappingPlace): Promise<{ repo?: RepoRef }> => run(core, "repo.inherit", { place }, async () => ({}));

/** 群在库里的位置 (群 > 域 > 项目)。 */
export function chatPlace(core: Core, channel: string): MappingPlace {
  const at = core.projects.placeOf(channel);
  return { project: at?.project ?? core.projects.projectOf(channel) ?? "", ...(at?.domain ? { domain: at.domain } : {}), channel };
}

/** 触发包与开议题用的生效仓库地址: 群资料 repo > 继承的。 */
export const effectiveRepoUrl = (core: Core, channel: string): string | undefined => chatRepo(core.chats.chat(channel))?.url;

/** 重算一个群的继承仓库; 变了才写群资料 (不改 updated, 不挪会话顺序) 并推 chat_sync。单聊与删了的群跳过。 */
export async function refreshChatRepo(core: Core, channel: string): Promise<boolean> {
  const meta = core.chats.chat(channel);
  if (!meta || meta.deleted || meta.kind === "dm") return false;
  const { repo } = await inheritRepo(core, chatPlace(core, channel));
  if (sameRepo(meta.repoInherit, repo)) return false;
  const { repoInherit: _old, ...rest } = meta;
  core.chats.replaceChat((repo ? { ...rest, repoInherit: repo } : rest) as ChatMeta);
  syncChat(core, channel);
  return true;
}

/** 重算项目层的继承仓库 (项目页头); 变了才写并推 projects 帧。 */
export async function refreshProjectRepo(core: Core, project: string): Promise<boolean> {
  const p = core.projects.project(project);
  if (!p) return false;
  const { repo } = await inheritRepo(core, { project, channel: "" });
  if (sameRepo(p.repoInherit, repo)) return false;
  core.projectFeed.change({ projects: [project] }, () => core.projects.setProjectRepo(project, repo ?? null));
  return true;
}

/** 一条映射的范围变了 (建, 改, 删): 群只算自己; 域算域里的群; 项目算项目本身与项目里的群。 */
export async function refreshScope(core: Core, scope: MappingScope): Promise<void> {
  if (scope.kind === "room") return void (await refreshChatRepo(core, scope.channel));
  const project = scope.kind === "project" ? scope.id : (core.projects.domain(domainOf(scope))?.project ?? "");
  if (!project) return;
  const domain = scope.kind === "domain" ? domainOf(scope) : undefined;
  if (scope.kind === "project") await refreshProjectRepo(core, project);
  for (const c of core.projects.places([project])) if (!domain || c.domain === domain) await refreshChatRepo(core, c.channel);
}
