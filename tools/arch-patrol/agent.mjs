// 巡检项 1 的 Agent 写死分支: 按产品 (Hark) 分支, 按种类分支, 有没有按产品多态的 adapter
import { loc } from "./repo.mjs";

const TS_DIRS = ["server/src/", "protocol/src/", "client/web/src/", "cli/src/"];
// 产品写死: 经 MANUAL_PRODUCTS 推导的判断函数, 会话走法 manual / gateway 的比较, Hark 专属的来源标记, 报错正则与 id 前缀
export const PRODUCT_RE = /\b(?:sessionViaOf|harkClassOf|isManual)\(|\bMANUAL_PRODUCTS\b|\borigin\s*(?:===|!==|:)\s*"hark"|hark_forbidden|\^hark_|\bvia\s*[!=]==\s*"(?:manual|gateway)"/;
// 定义处: 声明这几个名字的那一行, 以及 import 行
const PRODUCT_DEF = /^\s*(?:export\s+)?(?:const|function)\s+(?:MANUAL_PRODUCTS|harkClassOf|sessionViaOf|isManual)\b|^\s*import\b/;
// 种类也可能是函数返回值 (kindOfSlot(c.slot) === "cloud-poll", #1144 复扫漏网)
export const KIND_RE = /\b(?:kind|k)\s*[!=]==\s*"(?:local|cloud-user|cloud-poll)"|\bkindOf\w*\([^()]*\)\s*[!=]==\s*"(?:local|cloud-user|cloud-poll)"|\bfamily\s*[!=]==\s*"/;
// 种类名先存进常量再比 (const BRIDGE_KIND = "cloud-user"; g.kind === BRIDGE_KIND, #1144 复扫漏网): 按文件收常量名, 比较两边任一边是它就算
const KIND_ALIAS_DEF = /\bconst\s+(\w+)\s*(?::\s*[\w.<>| ]+)?=\s*"(?:local|cloud-user|cloud-poll)"/g;
export const kindAliasRe = (names) => new RegExp(`\\b(?:kind|k)\\s*[!=]==\\s*(?:${names.join("|")})\\b|\\b(?:${names.join("|")})\\s*[!=]==\\s*[\\w.?]*\\b(?:kind|k)\\b`);
const kindAliases = (src) => [...src.matchAll(KIND_ALIAS_DEF)].map((m) => m[1]);
// 种类名写在左边 ("cloud-user" === g.kind) 也算
const KIND_RE_REV = /"(?:local|cloud-user|cloud-poll)"\s*[!=]==\s*[\w.?]*\b(?:kind|k)\b/;
// "local" 也可能是本机删除, 路线种类: 只认看得到 Agent 种类的文件
const KIND_CTX = /AgentKind|AGENT_KINDS|AgentFamily|"cloud-user"|"cloud-poll"|agentKind/;
// 安卓只认比较与 when 分支 (#1167): 把常量当实参传 (AgentLine.of(.., AgentKind.CLOUD_POLL, ..)) 或作兜底值不是分支
export const KT_KIND_RE = /[!=]=\s*AgentKind\.(?:CLOUD_USER|CLOUD_POLL|LOCAL)\b|\bAgentKind\.(?:CLOUD_USER|CLOUD_POLL|LOCAL)\s*(?:[!=]=|->)|\bfamily\s*[!=]=\s*AgentFamily\./;
// 改规则前的安卓写法 (任何出现都算), 只为前后对比给出旧口径的数
const KT_KIND_ANY = /\bAgentKind\.(?:CLOUD_USER|CLOUD_POLL|LOCAL)\b|\bfamily\s*[!=]=\s*AgentFamily\./;
const KT_MAIN = "client/android/app/src/main/java/";
const KT_OTHER = ["client/android/app/src/pages/", "client/android/app/src/proto/"];
const KT_DEF = /\/proto\/AgentKinds\.kt$/;
// 按产品的适配器实现类 (extends BaseAgentAdapter) 所在文件: 产品特例本来就该写在那里, 命中单列 inAdapters, 不算写死分支 (#1167)
const ADAPTER_IMPL = /\bclass\s+\w+\s+extends\s+BaseAgentAdapter\b/;
// 安卓的产品写死 (#1144 第 3 轮): 协议端 #1167 收进适配器, 安卓 proto/main/pages 还按 MANUAL_PRODUCTS, isManual, manual(p), Hark 前缀 / 报错原话 / origin 写分支
export const KT_PRODUCT_RE = /\bMANUAL_PRODUCTS\b|\bisManual\(|\bmanual\((?:p|product)\)|"hark_|hark_forbidden|\bORIGIN_HARK\b|[!=]=\s*"hark"/;
const KT_PRODUCT_DIRS = [KT_MAIN, ...KT_OTHER];
const KT_ADAPTER_IMPL = /\bclass\s+\w+\s*:\s*AgentAdapter\(\)/;
const KT_PRODUCT_DEF = /^\s*(?:private\s+|internal\s+)?(?:(?:const\s+)?val\s+(?:MANUAL_PRODUCTS|ORIGIN_HARK)\s*=|fun\s+(?:isManual|manual)\s*\()/;
// 按模型 / 公司名写死 (#1144 第 3 轮): 种类, 产品, 实例, 品牌字段与协议产品表 (CTX_PRODUCTS, CLOUD_PRODUCTS, AG_INSTANCE_KINDS) 里的名字直接比较
const NAME_LISTS = ["CTX_PRODUCTS", "CLOUD_PRODUCTS", "AG_INSTANCE_KINDS"];
const NAME_SKIP = new Set(["other", "custom"]);
export function productNames(repo) {
  const src = repo.read("protocol/src/v1/ctx.ts") + repo.read("protocol/src/v1/agent-gui.ts");
  const out = new Set();
  for (const n of NAME_LISTS) for (const m of src.match(new RegExp(`\\b${n}\\s*=\\s*\\[([^\\]]*)\\]`))?.[1]?.matchAll(/"([\w-]+)"/g) ?? []) if (!NAME_SKIP.has(m[1])) out.add(m[1]);
  return [...out];
}
export const nameBranchRe = (names) => new RegExp(`\\b(?:kind|product|instance|brand)\\s*[!=]==\\s*"(?:${names.join("|")})"`);
const ADAPTER_RE = /\binterface\s+\w*AgentAdapter\b|\bclass\s+\w+\s+(?:extends|implements)\s+\w*AgentAdapter\b|\babstract\s+class\s+\w*Agent\w*\b/;

const part = (f) => (f.startsWith("server/") ? "server" : f.startsWith("protocol/") ? "protocol" : f.startsWith("client/web/") ? "web" : f.startsWith("cli/") ? "cli" : "android");
const byPart = (hits) => hits.reduce((o, h) => ({ ...o, [part(h.file)]: (o[part(h.file)] ?? 0) + 1 }), {});

export function productHits(repo) {
  return repo.grep(repo.files(TS_DIRS), PRODUCT_RE, (ln) => !PRODUCT_DEF.test(ln));
}
const inAdapter = (repo, h) => ADAPTER_IMPL.test(repo.read(h.file));

export function agentMetrics(repo) {
  const all = productHits(repo);
  const names = productNames(repo);
  const nameRe = names.length ? nameBranchRe(names) : null;
  const productLines = new Set(all.map(loc));
  const nameHits = nameRe ? repo.grep(repo.files(TS_DIRS), nameRe).filter((h) => !productLines.has(loc(h)) && !inAdapter(repo, h)) : [];
  const ktAll = repo.grep(repo.files(KT_PRODUCT_DIRS, /\.kt$/), KT_PRODUCT_RE, (ln) => !KT_PRODUCT_DEF.test(ln));
  const ktIn = (h) => KT_ADAPTER_IMPL.test(repo.read(h.file));
  const product = [...all.filter((h) => !inAdapter(repo, h)), ...nameHits, ...ktAll.filter((h) => !ktIn(h))];
  const inAdapters = [...all.filter((h) => inAdapter(repo, h)), ...ktAll.filter(ktIn)];
  const seen = new Set(product.map(loc));
  const tsFiles = repo.files(TS_DIRS).filter((f) => KIND_CTX.test(repo.read(f)));
  const tsLit = repo.grep(tsFiles, KIND_RE).concat(repo.grep(tsFiles, KIND_RE_REV));
  const tsAlias = tsFiles.flatMap((f) => {
    const names = kindAliases(repo.code(f));
    return names.length ? repo.grep([f], kindAliasRe(names)) : [];
  });
  const litSeen = new Set(tsLit.map(loc));
  const uniq = (hs) => [...new Map(hs.map((h) => [loc(h), h])).values()];
  const tsKind = uniq([...tsLit, ...tsAlias.filter((h) => !litSeen.has(loc(h)))]).filter((h) => !seen.has(loc(h)));
  const kt = /\.kt$/;
  const ktMain = repo.grep(repo.files(KT_MAIN, kt), KT_KIND_RE);
  const ktOther = repo.grep(repo.files(KT_OTHER, kt).filter((f) => !KT_DEF.test(f)), KT_KIND_RE);
  const kind = [...tsKind, ...ktMain];
  const adapters = repo.grep(repo.files(TS_DIRS), ADAPTER_RE);
  const ktAdapters = repo.grep(repo.files(KT_OTHER, kt), /\bopen\s+class\s+AgentAdapter\b|\bclass\s+\w+\s*:\s*AgentAdapter\(\)/);
  return {
    productBranches: {
      value: product.length,
      how: "server/protocol/web/cli 的 src 去注释后按行数 sessionViaOf( harkClassOf( isManual( MANUAL_PRODUCTS, origin 与 \"hark\" 比较或赋值, hark_forbidden, ^hark_, via 与 manual/gateway 比较; kind/product/instance/brand 与协议产品表 (CTX_PRODUCTS CLOUD_PRODUCTS AG_INSTANCE_KINDS, 不含 other custom) 里的名字比较 (schema 4); 安卓 proto/main/pages 的 MANUAL_PRODUCTS isManual( manual(p) \"hark_ hark_forbidden ORIGIN_HARK 与 == \"hark\" (schema 4); 排除测试, 假数据, 定义行与 import 行; 产品适配器实现类 (TS extends BaseAgentAdapter, 安卓 : AgentAdapter()) 文件里的命中单列 inAdapters, 不计入",
      byName: nameHits.length,
      android: ktAll.filter((h) => !ktIn(h)).length,
      byPart: byPart(product),
      inAdapters: inAdapters.length,
      items: product.map(loc),
    },
    kindBranches: {
      value: kind.length,
      how: "TS: (kind|k) ===/!== \"local|cloud-user|cloud-poll\" (种类名在左边也算), 与同文件里存了种类名的常量比较 (const X = \"cloud-user\"; kind === X, 单列 viaAlias), 与 family ===/!==, 只认看得到 Agent 种类的文件, 已计入产品分支的行不重复; 安卓: main/java 下与 AgentKind.CLOUD_USER|CLOUD_POLL|LOCAL 比较 (==, !=, when 分支) 与 family == AgentFamily. (#1167 起常量传参不算, 旧口径见 androidAnyRef)",
      byPart: byPart(kind),
      viaAlias: tsAlias.filter((h) => !litSeen.has(loc(h)) && !seen.has(loc(h))).length,
      androidPagesProto: ktOther.length,
      androidAnyRef: repo.grep(repo.files(KT_MAIN, kt), KT_KIND_ANY).length,
      items: kind.map(loc),
    },
    adapterRegistry: {
      value: adapters.length,
      how: "src 里 AgentAdapter 接口, extends/implements 它的类, 以及 abstract class *Agent* 的个数 (目标: 1 个接口 + 1 个基类 + 每个特例产品 1 个类); 安卓 proto 的 open class AgentAdapter 与其子类单列 android (schema 4)",
      android: ktAdapters.length,
      items: [...adapters, ...ktAdapters].map(loc),
    },
  };
}
