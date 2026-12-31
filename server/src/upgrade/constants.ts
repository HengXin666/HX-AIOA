// 数据版本 (#2460): 本版代码写出的数据版本; 加一段会改表结构或数据形状的迁移就 +1
export const SCHEMA_CODE = 1;
// 本版迁移跑完后, 能安全读写这份数据的最老代码版本; 只有收缩 (删列, 删表, 改名) 才抬高, 扩展 (加列, 加表) 不动, 门禁见 tools/check-migrations.mjs
export const SCHEMA_MIN_READER = 1;
// upgrade_mark 表的键: 闸门记录一行, 每个部署版本的书签一行
export const SCHEMA_KEY = "schema";
export const BM_PREFIX = "bm:";
// 书签留几份: DO 的时间点恢复本身只回溯 30 天, 多留无用
export const BM_KEEP = 5;
export const ERR_NO_BOOKMARK = "这个部署不支持按书签恢复 (只有 CF 的 SQLite Durable Object 支持)";
export const ERR_UNKNOWN_BOOKMARK = "不是本实例记过的书签, 也没给时间点";
export const ERR_SCHEMA_NEWER = "数据比当前代码新 (多半是代码回滚了), 本实例只读; 重新部署新版, 或按书签恢复, 见 docs/deploy/upgrade.md";
export const ERR_DEPLOY_OWNER = "只有部署主人能看或恢复升级书签";
