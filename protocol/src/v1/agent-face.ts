import { OTHER_PRODUCT, shownProduct, type AgentFamily, type AgentFeatured } from "./agent-kinds";
import type { AgentProduct } from "./ctx";

// 接入 Agent 的头像 (#711): 服务端经切点 agent.face 算好随本群在读下发, 两端所有画它的地方 (@ 候选与胶囊, 消息, 回合卡头, 成员与 Agent 列表) 只画这个字段
// avatar: 接入人设的图 id (GET /avatars/{id}); product: 单独展示的产品, 两端按它画品牌; 都没有画两端同一个兜底人形 (FACE_GLYPH)
export type AgentFace = { avatar?: string; product?: AgentProduct };
export const POINT_AGENT_FACE = "agent.face";
export type AgentFaceInput = { avatar?: string; product?: AgentProduct; family: AgentFamily; featured: AgentFeatured };

/** 切点 agent.face 的 core: 主人设的图 > 单独展示的产品 > 空 (兜底)。 */
export function agentFace({ avatar, product, family, featured }: AgentFaceInput): AgentFace {
  const shown = shownProduct(family, product, featured);
  return { ...(avatar ? { avatar } : {}), ...(shown !== OTHER_PRODUCT ? { product: shown } : {}) };
}
