#!/usr/bin/env node
// 接入改名, 权限与范围重配, 开通工作区一次配齐的线上实测 (#1212): 用接入人账号颁一把临时接入, 逐项验证后全部清掉
// 环境变量: AIOA_SERVER, AIOA_TOKEN (接入人账号); 可选 E2E_ROOM (群号), E2E_PROJECT (项目名), E2E_NEAR (新工作区建在哪个工作区旁边), E2E_REPO (owner/name, 不填自动挑一个还没放行的)
const server = process.env.AIOA_SERVER;
const owner = process.env.AIOA_TOKEN;
if (!server || !owner) {
  console.error("需要环境变量 AIOA_SERVER 和 AIOA_TOKEN");
  process.exit(1);
}
const V1 = "/api/v1";
const ROOM = process.env.E2E_ROOM ?? "100008";
const PROJECT = process.env.E2E_PROJECT ?? "HX-AIOA";
const NEAR = process.env.E2E_NEAR ?? "HX-AIOA";
const STAMP = Date.now().toString(36);
const WS = `e2e-prov-${STAMP}`;
let failed = 0;
const undo = [];

function check(name, ok, detail = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail === "" ? "" : `  ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 500)}`}`);
  if (!ok) failed += 1;
  return ok;
}

async function call(bearer, method, path, body) {
  const res = await fetch(server + path, { method, headers: { ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data };
}
const api = (m, p, b) => call(owner, m, p, b);

async function cleanup() {
  for (const f of undo.reverse()) {
    try {
      const r = await f.run();
      check(`清理: ${f.name}`, r.status < 300, r.status);
    } catch (e) {
      check(`清理: ${f.name}`, false, String(e));
    }
  }
}

try {
  const projects = (await api("GET", `${V1}/projects`)).data?.projects ?? [];
  const proj = projects.find((p) => p.name === PROJECT || p.id === PROJECT);
  if (!check(`找到项目 ${PROJECT}`, !!proj?.id, proj?.id ?? projects.map((p) => p.name))) throw new Error("stop");

  // 1. 颁一把临时接入: 群范围, read + send, 不勾 provision
  const name1 = `e2e-perm-${STAMP}`;
  const made = await api("POST", `${V1}/ctx-grants`, { kind: "local", name: name1, scope: { kind: "room", channel: ROOM }, perms: ["read", "send"], workspace: true, ttlDays: 1 });
  const gid = made.data?.grant?.id;
  const tok = made.data?.token;
  if (!check("颁临时接入 (群范围, read,send)", made.status === 200 && !!gid && !!tok, made.status === 200 ? gid : made.data)) throw new Error("stop");
  undo.push({ name: `吊销临时接入 ${gid}`, run: () => api("DELETE", `${V1}/ctx-grants/${gid}`) });
  const me = async () => (await call(tok, "GET", `${V1}/ctx/me`)).data;
  const me0 = await me();
  check("临时接入自查: 名字, 范围, 权限", me0?.id === gid && me0?.name === name1 && me0?.scope?.kind === "room" && !me0?.perms?.includes("provision"), { name: me0?.name, scope: me0?.scope, perms: me0?.perms });

  // 2. 安全: 没 provision 开不了; 自己给自己扩权不行
  const deny = await call(tok, "POST", `${V1}/ctx/workspaces`, { name: WS, near: NEAR });
  check("没勾 provision: 开通被拒 403", deny.status === 403, deny.data?.error ?? deny.data);
  const self = await call(tok, "PATCH", `${V1}/ctx-grants/${gid}`, { perms: ["read", "send", "provision"], scope: { kind: "project", id: proj.id } });
  const me1 = await me();
  check("临时接入用自己的令牌给自己扩权: 被拒, 权限与范围不变", self.status === 401 || self.status === 403, { status: self.status, perms: me1?.perms, scope: me1?.scope });

  // 3. 改名: 只换显示名, 令牌 id 与权限不变, 旧令牌照用
  const name2 = `e2e-renamed-${STAMP}`;
  const ren = await api("PATCH", `${V1}/ctx-grants/${gid}`, { name: name2 });
  const me2 = await me();
  check("接入人改名: 新名生效, id / 权限 / 令牌不变", ren.status === 200 && me2?.name === name2 && me2?.id === gid && JSON.stringify(me2?.perms) === JSON.stringify(me0?.perms), { status: ren.status, name: me2?.name, id: me2?.id });

  // 4. 权限与范围在线重配: 范围改成本项目, 勾 provision
  const re = await api("PATCH", `${V1}/ctx-grants/${gid}`, { scope: { kind: "project", id: proj.id }, perms: ["read", "send", "provision"] });
  const me3 = await me();
  check("接入人在线改范围 + 勾 provision: 同一把令牌立即生效", re.status === 200 && me3?.scope?.kind === "project" && me3?.scope?.id === proj.id && me3?.perms?.includes("provision"), { status: re.status, scope: me3?.scope, perms: me3?.perms, err: re.data?.error });

  // 5. 挑一个接入人 GitHub 看得到却还没放行的仓库, 记下原规则以便还原
  const gh = (await api("GET", `${V1}/gh/repos?fresh=1`)).data;
  const rules0 = gh?.rules;
  const repo = process.env.E2E_REPO ?? gh?.repos?.find((r) => !r.allowed)?.repo;
  check("GitHub: 找到一个还没放行的仓库做测试", !!repo && !!rules0, repo ?? gh);
  if (rules0) undo.push({ name: "还原 GitHub 允许的仓库规则", run: () => api("PUT", `${V1}/gh/rules`, rules0) });

  // 6. 记下项目映射原样
  const mapPath = `${V1}/mappings/${encodeURIComponent(proj.id)}`;
  const map0 = (await api("GET", mapPath)).data?.mapping ?? null;
  undo.push({ name: "还原项目映射", run: () => (map0 ? api("PUT", mapPath, { binds: map0.binds.map(({ conn, ws }) => ({ conn, ws })) }) : api("DELETE", mapPath)) });

  // 7. 开通: 建目录, 登记工作区, 直授, 并项目映射, 放行仓库, 给登录
  const body = { name: WS, near: NEAR, project: proj.id, ...(repo ? { repo } : {}) };
  const out = await call(tok, "POST", `${V1}/ctx/workspaces`, body);
  check("开通 hxaioa workspaces new 等价请求", out.status === 200, out.status === 200 ? `${out.data.host}:${out.data.path}` : out.data);
  const conns = (await api("GET", `${V1}/hxoa`)).data?.conns ?? [];
  for (const cn of conns) {
    const st = (await api("GET", `${V1}/hxoa/${cn.id}/state`)).data;
    const w = st?.workspaces?.find((x) => x.name === WS);
    if (w) undo.push({ name: `删除临时工作区 ${cn.name ?? cn.id}:${w.path}`, run: () => api("DELETE", `${V1}/hxoa/${cn.id}/workspaces/${w.id}`) });
  }
  for (const s of out.data?.steps ?? []) check(`  开通步骤 ${s.id}`, s.ok, s.note);
  // #1327: 先用开通自己的 drop 清 (目录, 直授, 映射绑定, 连接令牌, 开通放行的仓库), 上面的逐项还原兜底
  undo.push({ name: `drop 清掉开通留下的 ${WS}`, run: async () => {
    const d = await call(tok, "POST", `${V1}/ctx/workspaces`, { name: WS, drop: true, ...(repo ? { repo } : {}) });
    check("drop 清理", d.status === 200 && (d.data?.steps ?? []).every((s) => s.ok), d.data?.steps ?? d.data);
    return d;
  } });

  // 8. 核验: 再查一遍只读结果, 以及接入人视角三处
  const ver = await call(tok, "POST", `${V1}/ctx/workspaces`, { ...body, check: true });
  for (const s of ver.data?.steps ?? []) check(`  核验 ${s.id}`, s.ok, s.note);
  const list = (await call(tok, "GET", `${V1}/ctx/workspaces`)).data?.workspaces ?? [];
  check("令牌视角: hxaioa workspaces 里有新工作区且给登录", list.some((w) => w.name === WS && w.login), list.map((w) => w.name));
  const map1 = (await api("GET", mapPath)).data?.mapping;
  check("接入人视角: 项目映射里多了新工作区", !!map1?.binds?.some((b) => b.name === WS), map1?.binds?.map((b) => b.name));
  if (repo) {
    const gh1 = (await api("GET", `${V1}/gh/repos`)).data;
    check(`接入人视角: GitHub 允许的仓库里有 ${repo}`, !!gh1?.repos?.find((r) => r.repo.toLowerCase() === repo.toLowerCase())?.allowed);
  }
  console.log(`临时工作区路径: ${out.data?.host ?? ""}:${out.data?.path ?? ""}`);
} catch (e) {
  if (String(e) !== "Error: stop") check("脚本异常", false, String(e));
} finally {
  await cleanup();
  console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
  process.exit(failed ? 1 : 0);
}
