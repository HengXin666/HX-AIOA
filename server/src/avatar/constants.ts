// 头像统一 (#2123) 服务端常量
// 主人设置里的键: 没设头像时各类对象用哪个包; 迁移时同一账号下各令牌头像对不上的账号 (设置页 "谁在用" 提示一键统一); 老字段: 网关账号自选头像 { 裸账号 id: 图 id }
export const SETTING_AVATAR_DEFAULTS = "avatarDefaults";
export const SETTING_AVATAR_CONFLICTS = "avatarConflicts";
export const SETTING_CA_FACES = "caFaces";
// ev_meta 完成标记: 第 1 步 (本库), 第 2 与 3 步 (要问网关); 上线后不改名
export const AVATAR_REF_DONE_KEY = "avatar_ref_v1";
export const AVATAR_REF_CA_DONE_KEY = "avatar_ref_ca_v1";
// 迁移与本机上报写进 avatar_ref 的 by
export const BY_MIGRATE = "migrate";
// 头像 id 是内容哈希的前 24 位十六进制 (见 api-chats putAvatar)
export const AVATAR_IMG_RE = /^[0-9a-f]{24}$/;
// 问一个网关账号列表最多等多久 (迁移与设置页列账号), 超时当离线
export const GATEWAY_ASK_MS = 5000;
export const ERR_AVATAR_FORBIDDEN = "没有权限改这个头像";
export const ERR_AVATAR_IMG = "头像不存在, 先上传";
