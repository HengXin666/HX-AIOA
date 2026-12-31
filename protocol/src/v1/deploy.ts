// 部署目标与能力表 (#1480): 同一份 server 跑在 CF 或自托管的 workerd (docker) 上; 切点 deploy.caps 的入参, 结果与 core:
import { API_V1 } from "./constants";

export type DeployTarget = "cf" | "docker";
export type DeployCap = { id: string; name: string; on: boolean; why: string };
export type DeployCaps = { target: DeployTarget; caps: DeployCap[] };
// GET: 只有部署主人能读
export const PATH_DEPLOY_CAPS = `${API_V1}/deploy/caps`;
// 升级书签与数据版本闸门 (#2460): GET 列每个部署版本迁移前记的 DO 书签与闸门状态; POST 按书签恢复本实例, 都只给部署主人
export const PATH_DEPLOY_MARKS = `${API_V1}/deploy/marks`;
export const PATH_DEPLOY_RESTORE = `${API_V1}/deploy/restore`;
export type SchemaGate = "ok" | "newer" | "corrupt";
export type DeployMark = { ver: string; bm: string; at: number; code: number; ws: number };
export type DeployMarks = { gate: SchemaGate; code: number; minReader: number; data: { v: number; min: number } | null; marks: DeployMark[] };
export type DeployRestoreRequest = { bookmark?: string; at?: number };
export type DeployRestoreReply = { ok: true; bookmark: string; undo: string };
// 数据比代码新时写入口返回的错误码
export const CODE_SCHEMA_NEWER = "schema_newer";
export const CAP_MAIL_INGRESS = "mail.ingress";
export const CAP_CF_QUOTA = "cf.quota";
// 能力表要看的环境绑定与变量 (只传有没有, 不传值)
export const DEPLOY_HAS_KEYS = ["DRIVE", "CFD_ORIGIN", "CFD_TOKEN", "CF_API_TOKEN", "CF_ACCOUNT_ID", "FILES", "WORKFLOW_DB", "REVIEW_DB", "TEMP_MAIL_DB", "CF_VERSION_METADATA"] as const;
export type DeployHas = Partial<Record<(typeof DEPLOY_HAS_KEYS)[number], boolean>>;

const ONLY_CF = "只在 CF: ";

export const deployTargetOf = (v: string | undefined): DeployTarget => (v === "docker" ? "docker" : "cf");

const cap = (id: string, name: string, on: boolean, yes: string, no: string): DeployCap => ({ id, name, on, why: on ? yes : no });

/** core:deploy-caps: 按部署目标与绑定推出每项能力开没开; 插件经切点改 (如接了自托管收信的插件把邮件入站打开)。 */
export function deployCapsCore(target: DeployTarget, has: DeployHas): DeployCaps {
  const cf = target === "cf";
  const local = (what: string) => (cf ? what : "存在数据目录 (workerd 本地模拟)");
  return {
    target,
    caps: [
      cap(CAP_MAIL_INGRESS, "邮件入站", cf, "CF 邮件路由投到本 Worker 的信进邮件群", `${ONLY_CF}收信靠 CF 邮件路由, workerd 不跑 email 入口; 可改用 POST /mail 或 HX-Email Webhook`),
      cap("drive", "网盘 (HX-CF-Drive)", cf && !!(has.DRIVE && has.CFD_ORIGIN && has.CFD_TOKEN), "经 Service Binding 接入", cf ? "没配 DRIVE 绑定, CFD_ORIGIN 与 CFD_TOKEN" : `${ONLY_CF}Drive 经同账号 Service Binding 接入`),
      cap(CAP_CF_QUOTA, "CF 额度面板与提醒", cf && !!(has.CF_API_TOKEN && has.CF_ACCOUNT_ID), "读 CF 账号的当天用量", cf ? "没配 CF_API_TOKEN 与 CF_ACCOUNT_ID" : `${ONLY_CF}自托管不占 CF 额度`),
      cap("sql.meter", "SQL 行读写计量", true, cf ? "按入口记 Hub 的 SQLite 行读写" : "照样记, 自托管不计费, 只作参考", ""),
      cap("files", "附件存储", !!has.FILES, local("R2 桶 FILES"), "没绑 FILES, 文件接口返回 503"),
      cap("workflow.db", "工作流库", !!has.WORKFLOW_DB, local("D1 库 WORKFLOW_DB"), "没绑 WORKFLOW_DB, 工作流页报存储不可用"),
      cap("review.db", "代码评审库", !!has.REVIEW_DB, local("D1 库 REVIEW_DB"), "没绑 REVIEW_DB, 代码评审报评审存储不可用, 不开新轮"),
      cap("mail.db", "邮件索引与插件数据库", !!has.TEMP_MAIL_DB, local("D1 库 TEMP_MAIL_DB"), "没绑 TEMP_MAIL_DB, 邮件页没有列表, 待办存 Hub"),
      cap("version", "部署版本", !!has.CF_VERSION_METADATA, "换部署时稳定结果缓存作废重查一次", cf ? "没绑版本元数据, 缓存不分部署" : "workerd 没有版本元数据, 缓存不分部署"),
    ],
  };
}
