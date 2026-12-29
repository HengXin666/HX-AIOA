import { OTHER_PRODUCT, shownProduct, type AgentFamily, type AgentFeatured } from "./agent-kinds";
import type { AvatarShown } from "./avatar";
import type { AgentProduct } from "./ctx";

// 接入 Agent 的头像 (#711): 服务端经切点 agent.face 算好随本群在读下发, 两端所有画它的地方 (@ 候选与胶囊, 消息, 回合卡头, 成员与 Agent 列表) 只画这个字段
// avatar: 接入人设的图 id (GET /avatars/{id}); seed: 它第一次接入时给自己生成的头像种子 (切点 agent.face.generate); product: 单独展示的产品, 两端按它画品牌
// 画法: avatar > seed > product > 两端同一个兜底 (按来源 id 选一张内置二次元头像, 切点 ui.avatar.fallback)
// shown (#2123): 服务端经 avatar.resolve 算好的那张, 新版两端只画它; avatar / seed 是老字段, 过渡一个版本照旧下发
export type AgentFace = { avatar?: string; seed?: string; product?: AgentProduct; shown?: AvatarShown };
export const POINT_AGENT_FACE = "agent.face";
// 第一次接入时给自己生成头像 (服务端切点): core 按令牌 id 与接入时间出一个种子存进令牌; 用户设过图的不生成
export const POINT_AGENT_FACE_GENERATE = "agent.face.generate";
// 谁能改接入 Agent 的名字与头像 (服务端切点): core 只有颁发令牌的人 (创建者); 两端入口照服务端下发的 canEdit 出
export const POINT_AGENT_PROFILE = "agent.grant.profile";
// 没设头像时的兜底画法 (界面切点): core 是 Agent 画第 animeAvatarIndex(seed) 张内置二次元头像, 人与其余来源画中性图形; 插件可整个替换或在上面再盖一层
export const POINT_AVATAR_FALLBACK = "ui.avatar.fallback";
export type AgentFaceInput = { avatar?: string; seed?: string; product?: AgentProduct; family: AgentFamily; featured: AgentFeatured };

/** 切点 agent.face 的 core: 主人设的图 > 自己生成的头像 (有图时不给 seed) > 单独展示的产品 > 空 (兜底); product 照旧随附, 两端有 avatar 或 seed 时不画品牌。 */
export function agentFace({ avatar, seed, product, family, featured }: AgentFaceInput): AgentFace {
  const shown = shownProduct(family, product, featured);
  return { ...(avatar ? { avatar } : seed ? { seed } : {}), ...(shown !== OTHER_PRODUCT ? { product: shown } : {}) };
}

// ---- 二次元默认头像 (内置图, 只给 Agent, #757) ----
// 两端各放同一份图: Web client/web/src/ui/kit/anime/NN.webp, 安卓 kit 的 composeResources/drawable/anime_avatar_NN.webp (NN 从 01 起); 加图要两端同时加并改这个数
export const ANIME_AVATAR_COUNT = 61;

const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;
/** FNV-1a 32 位 (与两端 mascotIndex 同一个哈希)。 */
export function fnv32(s: string): number {
  let h = FNV_OFFSET;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), FNV_PRIME);
  return h >>> 0;
}

/** 种子 -> 第几张内置二次元头像 (0 起); 两端同号, 对照样例 protocol/fixtures/anime-avatar/index.json。 */
export const animeAvatarIndex = (seed: string): number => fnv32(seed) % ANIME_AVATAR_COUNT;

/** 第一次接入时生成头像的 core 种子: 令牌 id + 接入时间, 同一把令牌每次接入重来也不会撞上同一张兜底图。 */
export const animeSeedOf = (id: string, now: number): string => `${id}.${now.toString(36)}`;
