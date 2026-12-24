// 巡检项 1 的 Agent 写死分支: 按产品 (Hark) 分支, 按种类分支, 有没有按产品多态的 adapter
import { loc } from "./repo.mjs";

const TS_DIRS = ["server/src/", "protocol/src/", "client/web/src/", "cli/src/"];
// 产品写死: 经 MANUAL_PRODUCTS 推导的判断函数, 会话走法 manual / gateway 的比较, Hark 专属的来源标记, 报错正则与 id 前缀
export const PRODUCT_RE = /\b(?:sessionViaOf|harkClassOf|isManual)\(|\bMANUAL_PRODUCTS\b|\borigin\s*(?:===|!==|:)\s*"hark"|hark_forbidden|\^hark_|\bvia\s*[!=]==\s*"(?:manual|gateway)"/;
// 定义处: 声明这几个名字的那一行, 以及 import 行
const PRODUCT_DEF = /^\s*(?:export\s+)?(?:const|function)\s+(?:MANUAL_PRODUCTS|harkClassOf|sessionViaOf|isManual)\b|^\s*import\b/;
export const KIND_RE = /\b(?:kind|k)\s*[!=]==\s*"(?:local|cloud-user|cloud-poll)"|\bfamily\s*[!=]==\s*"/;
// "local" 也可能是本机删除, 路线种类: 只认看得到 Agent 种类的文件
const KIND_CTX = /AgentKind|AGENT_KINDS|AgentFamily|"cloud-user"|"cloud-poll"|agentKind/;
export const KT_KIND_RE = /\bAgentKind\.(?:CLOUD_USER|CLOUD_POLL|LOCAL)\b|\bfamily\s*[!=]=\s*AgentFamily\./;
const KT_MAIN = "client/android/app/src/main/java/";
const KT_OTHER = ["client/android/app/src/pages/", "client/android/app/src/proto/"];
const KT_DEF = /\/proto\/AgentKinds\.kt$/;
const ADAPTER_RE = /\binterface\s+\w*AgentAdapter\b|\bclass\s+\w+\s+(?:extends|implements)\s+\w*AgentAdapter\b|\babstract\s+class\s+\w*Agent\w*\b/;

const part = (f) => (f.startsWith("server/") ? "server" : f.startsWith("protocol/") ? "protocol" : f.startsWith("client/web/") ? "web" : f.startsWith("cli/") ? "cli" : "android");
const byPart = (hits) => hits.reduce((o, h) => ({ ...o, [part(h.file)]: (o[part(h.file)] ?? 0) + 1 }), {});

export function productHits(repo) {
  return repo.grep(repo.files(TS_DIRS), PRODUCT_RE, (ln) => !PRODUCT_DEF.test(ln));
}

export function agentMetrics(repo) {
  const product = productHits(repo);
  const seen = new Set(product.map(loc));
  const tsKind = repo.grep(repo.files(TS_DIRS), KIND_RE, (ln, f) => KIND_CTX.test(repo.read(f))).filter((h) => !seen.has(loc(h)));
  const kt = /\.kt$/;
  const ktMain = repo.grep(repo.files(KT_MAIN, kt), KT_KIND_RE);
  const ktOther = repo.grep(repo.files(KT_OTHER, kt).filter((f) => !KT_DEF.test(f)), KT_KIND_RE);
  const kind = [...tsKind, ...ktMain];
  const adapters = repo.grep(repo.files(TS_DIRS), ADAPTER_RE);
  return {
    productBranches: {
      value: product.length,
      how: "server/protocol/web/cli 的 src 去注释后按行数 sessionViaOf( harkClassOf( isManual( MANUAL_PRODUCTS, origin 与 \"hark\" 比较或赋值, hark_forbidden, ^hark_, via 与 manual/gateway 比较; 排除测试, 假数据, 定义行与 import 行",
      byPart: byPart(product),
      items: product.map(loc),
    },
    kindBranches: {
      value: kind.length,
      how: "TS: (kind|k) ===/!== \"local|cloud-user|cloud-poll\" 与 family ===/!==, 只认看得到 Agent 种类的文件, 已计入产品分支的行不重复; 安卓: main/java 下 AgentKind.CLOUD_USER|CLOUD_POLL|LOCAL 与 family == AgentFamily.",
      byPart: byPart(kind),
      androidPagesProto: ktOther.length,
      items: kind.map(loc),
    },
    adapterRegistry: {
      value: adapters.length,
      how: "src 里 AgentAdapter 接口, extends/implements 它的类, 以及 abstract class *Agent* 的个数 (目标: 1 个接口 + 1 个基类 + 每个特例产品 1 个类)",
      items: adapters.map(loc),
    },
  };
}
