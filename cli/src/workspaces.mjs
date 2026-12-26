import { ApiError } from "./http.mjs";
import { PATH_CTX_WORKSPACES as PATH_WS, PATH_CTX_WORKSPACES_GRANT as PATH_WS_GRANT } from "./paths.gen.mjs";

// hxaioa workspaces (#749): 外接令牌能用的工作区, 同一仓库在几台机器上的合成一项, 服务端按主人设的机器顺序与在线挑好该连哪台
// 开通要在那台机器上建目录, 建库 (clone), 等慢机器读完状态, 常常超过普通请求的 15 秒; 不是幂等的, 超时也不重发 (#1212 线上: 重发撞上前一次, 报 409 却留下半截)
export const PROVISION_TIMEOUT_MS = 300_000;
const NO_PROMPT = "这一项没有连接提示词: 名字不对, 这把令牌接入时没开工作区, 或那台机器现在连不上";

// 老服务端原样回 hxoad 的远端地址, https://user:token@ 里的凭据不往外打
const noCreds = (url) => url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, "$1").replace(/[?#].*$/, "");
const safe = (r) => ({ ...r, workspaces: (r.workspaces ?? []).map((w) => (typeof w.remote === "string" ? { ...w, remote: noCreds(w.remote) } : w)) });

const cand = (c) => `${c.host}${c.online ? "" : " (离线)"}`;

/** 文字版: 每项一行 名字 / 机器 / 路径, 下一行登录; 没权限时只列。 */
export function wsText(r) {
  const list = r.workspaces ?? [];
  if (!list.length) return "没有可用的工作区: 这把令牌的范围没有映射工作区, 请主人在项目, 域或群的设置里加";
  const head = `可用工作区 ${list.length} 个 (机器顺序: ${(r.order ?? []).join(" > ") || "无"})${r.granted ? "" : "; 接入时没开工作区, 只列不给登录"}`;
  const rows = list.flatMap((w) => {
    const others = (w.candidates ?? []).filter((c) => c.conn !== w.pick.conn || c.ws !== w.pick.ws);
    const line = `${w.profile}  ${w.name} · ${cand(w.pick)} · ${w.pick.path}${others.length ? `  备用: ${others.map(cand).join(", ")}` : ""}${w.note ? `  ${w.note}` : ""}`;
    return [line, ...(w.login ? [`  ${w.login}`] : [])];
  });
  return [head, ...rows, "", "拿某个工作区那台 hxoad 的连接提示词: hxaioa workspaces --prompt <名字>"].join("\n");
}

const MARK = { true: "✓", false: "✗" };
const STEP_LABEL = { workspace: "工作区", grant: "直授给你", mapping: "项目映射", github: "GitHub 放行", login: "登录" };

/** 开通结果的文字版 (#1212): 每项一行 ✓/✗ 名称: 说明, 跳过的标 "-"; 最后一行下一步。 */
export function provisionText(r) {
  const rows = (r.steps ?? []).map((s) => `${s.skipped ? "-" : MARK[!!s.ok]} ${STEP_LABEL[s.id] ?? s.id}: ${s.note}`);
  const bad = (r.steps ?? []).filter((s) => !s.ok).length;
  const head = `${r.name}${r.host ? ` · ${r.host}:${r.path}` : ""} ${bad ? `还差 ${bad} 项` : "全部配好"}`;
  return [head, ...rows, ...(r.next ? ["", `下一步: ${r.next}`] : [])].join("\n");
}

async function provision(call, p, v, sub, name) {
  if (!name) throw new ApiError(0, `用法: hxaioa workspaces ${sub} <名字> [--near 工作区] [--repo owner/name] [--project 项目]`);
  const body = { name, ...(v.near ? { near: v.near } : {}), ...(v.repo ? { repo: v.repo } : {}), ...(v.project ? { project: v.project } : {}), ...(sub === "check" ? { check: true } : {}) };
  const r = await call(p, "POST", PATH_WS, body, { timeoutMs: PROVISION_TIMEOUT_MS, retries: 0 });
  return v.json ? JSON.stringify(r, null, 2) : provisionText(r);
}

/** 转授结果的文字版 (#1726): 授给谁, 这次加了收了几个, 它现在直授的全部。 */
export function grantText(r) {
  const now = (r.workspaces ?? []).map((w) => w.name).join(", ") || "无";
  return `${r.to.name} (${r.to.id}): 加 ${r.added.length} 个, 收 ${r.dropped.length} 个; 现在直授 ${now}\n它下一次 hxaioa workspaces 就带这些的登录`;
}

// grant 授, ungrant 收 (#1726): 要 provision; 只能转授自己清单里有, 颁发人机器上的工作区
async function grant(call, p, v, sub, to, names) {
  if (!to || !names.length) throw new ApiError(0, `用法: hxaioa workspaces ${sub} <令牌 id 或名字> <工作区名...>`);
  const r = await call(p, "POST", PATH_WS_GRANT, { to, [sub === "grant" ? "add" : "drop"]: names });
  return v.json ? JSON.stringify(r, null, 2) : grantText(r);
}

export async function workspaces(call, p, v, args = []) {
  const [sub, name, ...rest] = args;
  if (sub === "new" || sub === "check") return provision(call, p, v, sub, name);
  if (sub === "grant" || sub === "ungrant") return grant(call, p, v, sub, name, rest);
  const r = await call(p, "GET", `${PATH_WS}${v.prompt ? `?prompt=${encodeURIComponent(v.prompt)}` : ""}`);
  if (v.prompt) {
    const hit = (r.workspaces ?? []).find((w) => w.profile === v.prompt);
    if (!hit?.prompt) throw new ApiError(0, NO_PROMPT);
    return hit.prompt;
  }
  return v.json ? JSON.stringify(safe(r), null, 2) : wsText(r);
}
