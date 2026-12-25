const TABLE_RE = /[^a-z0-9_]/g;

/** 服务端插件自建表的前缀 `p_<插件 id>_` (#200): ctx.table 与按插件计量 (#1442) 共用这一条规则。 */
export const pluginTablePrefix = (id: string): string => `p_${id.replace(TABLE_RE, "_")}_`;

export const pluginTable = (id: string, name: string): string => pluginTablePrefix(id) + name;
