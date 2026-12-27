import { spawnSync } from "node:child_process";
import { ApiError } from "./http.mjs";
import { PATH_CTX_WORKSPACES as PATH_WS, PATH_CTX_WORKSPACES_GRANT as PATH_WS_GRANT, PATH_CTX_WS_CHECK as PATH_WS_CHECK } from "./paths.gen.mjs";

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

// 自检 (#2024): 清单里每个带登录的工作区真连一遍, 过一个就算能干活; 结果回报服务端 (POST /ctx/workspaces/check), 人员池, 选人, 换人与两端右栏只认它
// HXAIOA_HXOA 换 hxoa 命令 (同 next.mjs); 每步最多 STEP_TIMEOUT_MS, 卡住算没过
const STEP_TIMEOUT_MS = 90_000;
const LOGIN_RE = /--base\s+(\S+)\s+--login\s+(\S+)/;
const WHY_MAX = 160;
const tail = (r) => `${r.error?.code === "ETIMEDOUT" ? "超时" : ""}${String(r.stderr || r.stdout || r.error?.message || "").replace(/\s+/g, " ").trim()}`.slice(-WHY_MAX);

/** 真连一个工作区: 登录, 读一行 AGENTS.md, 在工作区里 git ls-remote origin; 给 undefined (过) 或没过的那步与原话。 */
export function checkOne(w, run = spawnSync) {
  const m = LOGIN_RE.exec(w.login ?? "");
  if (!m) return "清单没给登录串";
  const bin = process.env.HXAIOA_HXOA || "hxoa";
  const env = { ...process.env, HXOA_PROFILE: w.profile };
  const step = (label, args) => {
    const r = run(bin, args, { env, encoding: "utf8", timeout: STEP_TIMEOUT_MS });
    if (r.error?.code === "ENOENT") return "本机没装 hxoa (照接入说明装上再跑 hxaioa workspaces selfcheck)";
    return r.status === 0 ? undefined : `${label}没过: ${tail(r) || `退出码 ${r.status}`}`;
  };
  return step("登录", ["--base", m[1], "--login", m[2]]) ?? step("读代码", ["cat", "AGENTS.md", "1", "1"]) ?? step("拉代码 (git ls-remote origin)", ["exec", "--", "git ls-remote --exit-code origin HEAD"]);
}

/** 清单逐个自检; 一个都没登录串时用清单里的说明当原因。 */
export function selfcheckOf(r, run = spawnSync) {
  const list = r.workspaces ?? [];
  if (!list.length) return { ok: false, why: "清单里没有工作区: 这把令牌的范围没有映射工作区, 也没有直授" };
  if (!r.granted) return { ok: false, why: "接入时没开工作区, 清单不给登录" };
  const tried = list.filter((w) => w.login);
  if (!tried.length) return { ok: false, why: `都没给登录: ${list.map((w) => `${w.profile} ${w.note || "无说明"}`).join("; ")}`.slice(0, WHY_MAX * 2) };
  const res = tried.map((w) => ({ w, why: checkOne(w, run) }));
  const ok = res.filter((x) => !x.why).map((x) => x.w.profile);
  return ok.length ? { ok: true, ws: ok } : { ok: false, why: res.map((x) => `${x.w.profile}: ${x.why}`).join("; ").slice(0, WHY_MAX * 2) };
}

/** hxaioa workspaces selfcheck: 自检并回报, 打印每项结果; 回报失败不影响退出码 0/1 只看自检。 */
export async function selfcheck(call, p, v, run = spawnSync) {
  const r = await call(p, "GET", PATH_WS);
  const c = selfcheckOf(r, run);
  const sent = await call(p, "POST", PATH_WS_CHECK, c).then(() => "已回报", (e) => `没回报上 (${e.message})`);
  if (v.json) return JSON.stringify({ ...c, sent }, null, 2);
  const text = c.ok ? `工作区自检过了: ${c.ws.join(", ")} 能登录, 能读代码, 能拉代码; ${sent}` : `工作区自检没过: ${c.why}; ${sent}\n修法: 请接入你的人在群资料里点 取消并重新接入 (或 hxaioa ctx reconnect <你的令牌 id>), 修好后再跑 hxaioa workspaces selfcheck`;
  if (!c.ok) process.exitCode = 1;
  return text;
}

/** 报到即自检 (#2024, ctx login 末尾): 接入时开了工作区且本机装了 hxoa 才跑 (没装时只提示, 不回报假失败); 给接在登录那行后的一段 (换行开头) 或空串, 出错不影响登录。 */
export async function autoSelfcheck(call, p, run = spawnSync) {
  const bin = process.env.HXAIOA_HXOA || "hxoa";
  try {
    const r = await call(p, "GET", PATH_WS);
    if (!r.granted || !(r.workspaces ?? []).some((w) => w.login)) return "";
    if (run(bin, ["help"], { encoding: "utf8", timeout: STEP_TIMEOUT_MS }).error?.code === "ENOENT") return "\n带了工作区: 装好 hxoa 后跑 hxaioa workspaces selfcheck 自检并回报, 不过的不算能干活";
    const c = selfcheckOf(r, run);
    await call(p, "POST", PATH_WS_CHECK, c);
    return c.ok ? `\n工作区自检过了: ${c.ws.join(", ")}` : `\n工作区自检没过: ${c.why} (已回报; 修好后跑 hxaioa workspaces selfcheck)`;
  } catch (e) {
    return `\n工作区自检没跑成: ${e.message}`;
  }
}

export async function workspaces(call, p, v, args = []) {
  const [sub, name, ...rest] = args;
  if (sub === "selfcheck") return selfcheck(call, p, v);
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
