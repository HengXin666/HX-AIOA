import type { Hub } from "./hub";
import type { HxoaWatcher } from "./hxoa/watcher";

export interface Env {
  HUB: DurableObjectNamespace<Hub>;
  // 可选, hxoa 提醒的轮询外包 (#1080); 没绑时照旧由 Hub 的闹钟轮询
  HXOA_WATCH?: DurableObjectNamespace<HxoaWatcher>;
  AUTH_TOKEN: string;
  // 部署目标 (#1480): 自托管配置写 docker, CF 上不配即 cf; 能力表切点 deploy.caps 按它推
  DEPLOY_TARGET?: string;
  // 可选, 部署版本 (#1401): schema_ver 的稳定结果换部署就重查一次; 没绑 (本地, 测试) 时不分部署
  CF_VERSION_METADATA?: { id: string };
  TOKEN_SECRET?: string;
  SETUP_CODE?: string;
  MIPUSH_APP_SECRET?: string;
  MIPUSH_PACKAGE?: string;
  WXPUSHER_APP_TOKEN?: string;
  WXPUSHER_UID?: string;
  // 可选, Web Push (VAPID): 公钥 (未压缩点 base64url), 私钥 (base64url 的 d 或 JWK), 主体 (mailto: 或 https:); 三项缺一就不提供
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  GITHUB_TOKEN?: string;
  // 所有变量的说明, 级别与归属见 docs/deploy/env.md, 改这里要同步改那张表
  // GitHub 授权插件的设备码流程: id 和 secret 一起配, secret 用于 8 小时到期后续期
  GH_CLIENT_ID?: string;
  GH_CLIENT_SECRET?: string;
  // bgm.tv 番剧插件 OAuth (#910): 三项一起配才开跳转授权, 缺了只能用 PAT
  BGM_CLIENT_ID?: string;
  BGM_CLIENT_SECRET?: string;
  BGM_REDIRECT_URI?: string;
  // CF 额度页: 只读 Account Analytics token 与账号 id
  CF_API_TOKEN?: string;
  CF_ACCOUNT_ID?: string;
  // 可选, 邮件插件转发目标邮箱 (#2284): CF 令牌, 权限 Email Routing Addresses Edit, 账号 id 同上
  CF_MAIL_TOKEN?: string;
  // 可选, 手动转到邮箱 (#2284): CF send_email 绑定 (只能发给账号下已验证的地址), 发信地址 (CF 路由域名上的); 没配 MAIL_FROM 时用那封信的投递地址
  MAIL_OUT?: SendEmail;
  MAIL_FROM?: string;
  // 可选, 计量流水 (#1749): Workers Analytics Engine 数据集, SQL 计量每次并入的增量另写一份, ctx cf 按丢段补回; 没绑时不记
  METER_TAPE?: AnalyticsEngineDataset;
  // 可选, 临时邮箱库, 每天清理超期邮件
  TEMP_MAIL_DB?: D1Database;
  // 可选, 工作流插件自己的库 (#1440): 用户工作流与评审节点的运行记录; 没绑定时工作流接口返回 409
  WORKFLOW_DB?: D1Database;
  // 可选, 代码评审插件自己的库 (#2273), 不与别的库共用; 没绑定时插件不开新轮
  REVIEW_DB?: D1Database;
  // 可选, 文件桶 (R2), 没绑定时文件接口返回 503
  FILES?: R2Bucket;
  // 可选, HX-CF-Drive: Service Binding, Drive 公网地址, Drive 后台建的受限令牌 (根目录 /aioa); 三项都配了才算接入
  DRIVE?: Fetcher;
  CFD_ORIGIN?: string;
  CFD_TOKEN?: string;
  // 可选, 网盘 (#154) 用的 Drive 令牌 (根目录 /, read+write, 要用量加 stats); 没配时网盘用 CFD_TOKEN, 范围是它的根目录 (#157)
  CFD_DRIVE_TOKEN?: string;
  // 可选, 插件市场根地址 (本地测试指向本机目录服务); 不配就用仓库 main 分支的 plugins/
  PLUGIN_MARKET?: string;
  // 可选, 微软翻译 (F0 免费层): 密钥, 区域资源的区域 (全局资源不填), 每月自动停止线 (字符, 默认 180 万)
  AZURE_TRANSLATOR_KEY?: string;
  AZURE_TRANSLATOR_REGION?: string;
  TRANSLATE_MONTH_LIMIT?: string;
  // 可选, 强制翻译通道: azure | google; 不填时有微软密钥用微软, 否则用谷歌免费通道
  TRANSLATE_PROVIDER?: string;
  // 可选, 独立评审节点 (#769): Actions 签交接物用的密钥, 与仓库 secret 同值; 没配时评审入口 503
  WORKFLOW_HOOK_SECRET?: string;
}
