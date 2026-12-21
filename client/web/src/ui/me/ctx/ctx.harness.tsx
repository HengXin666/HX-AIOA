import {
  PATH_AVATAR,
  PATH_CHATS,
  PATH_CTX_FILTERS,
  PATH_CTX_GRANTS,
  PATH_SETTINGS,
  PATH_USERS,
  CTX_SETTING_TTL,
  CTX_TTL_DEFAULT_DAYS,
  CTX_TTL_MAX_DAYS,
  ctxTtlValid,
  agentBaseName,
  tokenKindOf,
  type CtxFilter,
  type CtxGrant,
  type CtxGrantCreate,
  type CtxGrantPatch,
  type EventEnvelope,
} from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { PATH_PROJECTS, PROJECTS_FRAME } from "../../../core/projects-const";
import { projects } from "../../../core/projects";
import { chats } from "../../../core/chats";
import { MOCK_CHATS, MOCK_ME, MOCK_NOW, MOCK_PROJECTS, MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockAvatar, mockSignIn } from "../../dev/harness";
import CtxPage from "./CtxPage";
import { useLoc } from "../../../app/router";

// ?mock=ctx: 外接令牌页 (#350 验收截图), 主人视角; 两个令牌 (一个已过期), 一个过滤器 (mask 规则), 需求评审群有最近消息可预览
const DAY = 86_400_000;
const AVATAR_BASE = PATH_AVATAR.replace("{id}", "");
const GRANT_BASE = `${PATH_CTX_GRANTS}/`;
const FILTER_BASE = `${PATH_CTX_FILTERS}/`;
const MSG_RE = /\/chats\/([^/]+)\/messages$/;
const json = (status: number, error: string, code: string) => Response.json({ error, code }, { status });

let grants: CtxGrant[] = [
  // &register (#892 盲审): Codex 颁发时勾了 可自助接入群, 令牌卡权限行列出它
  { id: "ctx_cx01", name: "Codex", uid: MOCK_ME, kind: "local", scope: { kind: "project", id: "j:dev" }, perms: new URLSearchParams(location.search).has("register") ? ["read", "listen", "send", "register"] : ["read", "listen", "send"], triggers: ["mention"], mention: { mode: "list", users: ["u_xm", "u_xh", "u_xy"] }, filter: "f_out", prefix: "hxc_7f3a", created: MOCK_NOW - 9 * DAY, expires: MOCK_NOW + 81 * DAY, used: MOCK_NOW - 12 * 60_000, client: "hxaioa/0.7.4 node/22.12.0" },
  { id: "ctx_cc01", name: "Claude", uid: MOCK_ME, kind: "local", scope: { kind: "domain", id: "d:d_req" }, perms: ["read"], triggers: ["mention"], prefix: "hxc_19be", created: MOCK_NOW - 40 * DAY, expires: MOCK_NOW - 2 * DAY, used: MOCK_NOW - 5 * DAY, client: "hxaioa/0.7.2 node/20.11.1" },
];
// 与服务端一样逐键合并, ctxTtlDays 不合法 400 (#472); 颁发不带有效期时按它算到期
let settings: Record<string, unknown> = { ctxIssuerPrefix: true, [CTX_SETTING_TTL]: CTX_TTL_DEFAULT_DAYS };
const patchSettings = (p: Record<string, unknown>) => {
  const ttl = p[CTX_SETTING_TTL];
  if (ttl !== undefined && ttl !== null && !ctxTtlValid(ttl)) return json(400, `${CTX_SETTING_TTL} 必须是 1 到 ${CTX_TTL_MAX_DAYS} 的整数`, "bad_request");
  settings = Object.fromEntries(Object.entries({ ...settings, ...p }).filter(([, v]) => v !== null));
  return { settings };
};
let filters: CtxFilter[] = [
  { id: "f_out", name: "不给外人看的", v: 1, rules: [{ when: { text: "密码|token" }, do: "mask" }, { when: { from: ["u_xh"] }, do: "alias", as: "同事 A" }, { when: { rooms: ["1004"] }, do: "drop" }] },
];

const say = (seq: number, by: string, title: string): EventEnvelope => {
  const u = MOCK_USERS.find((x) => x.id === by)!;
  return { id: `m${seq}`, seq, ts: MOCK_NOW - (40 - seq) * 60_000, kind: "event", channel: "1001", priority: "happening", by, source: { type: "user", id: `user:${by}`, name: u.display }, data: { title, severity: "info" } };
};
const MESSAGES = [
  say(31, "u_xm", "@Codex 帮忙看下 #230 的缓存键"),
  say(32, "u_xh", "我这边复现了, 日志贴群文件了"),
  say(33, MOCK_ME, "测试环境密码是 hx-2026, 别外传"),
  say(34, "u_xy", "需求评审改到周四下午三点"),
  say(35, "u_xh", "token 我已经轮换过了"),
  say(36, "u_xm", "好, 我周四前把方案写完"),
];

const PROMPT = (name: string, token: string, product = "other") =>
  [
    `帮我在 ${product} 里接入 HX-AIOA, 你是外接机器人 "${name}"。按下面步骤接入:`,
    "1. 安装 CLI 0.7.4 (假数据, 真接入语由服务端给)",
    `2. hxaioa ctx login --base https://oa.example.com --token ${token}`,
    "3. 后台循环: hxaioa ctx listen --exec ./on-mention.sh",
    "4. 被 @ 后读上下文 (hxaioa ctx messages / thread), 用 hxaioa ctx send 引用回帖。",
  ].join("\n");

mockApi(MOCK_USERS[0]!, (path, init) => {
  const method = init?.method ?? "GET";
  const body = () => JSON.parse(String(init?.body ?? "{}")) as unknown;
  if (path === PATH_USERS) return { users: MOCK_USERS };
  if (path.startsWith(AVATAR_BASE)) {
    const id = decodeURIComponent(path.slice(AVATAR_BASE.length));
    return mockAvatar(id);
  }
  if (path === PATH_CHATS) return { chats: MOCK_CHATS };
  if (path === PATH_PROJECTS) return MOCK_PROJECTS;
  if (path === PATH_SETTINGS) return method === "GET" ? { settings } : patchSettings(body() as Record<string, unknown>);
  const msg = MSG_RE.exec(path);
  if (msg) return { messages: msg[1] === "1001" ? MESSAGES : [], head: 40 };
  if (path === PATH_CTX_GRANTS && method === "GET") return { grants };
  if (path === PATH_CTX_GRANTS && method === "POST") {
    const { product, name: asked, ...b } = body() as CtxGrantCreate;
    // 种类同服务端按协议推导, 认不出拒收
    const kind = tokenKindOf(b.kind, product);
    if (!kind) return json(400, "认不出是哪种 Agent", "bad_request");
    const name = asked ?? agentBaseName(kind, product);
    if (grants.some((g) => g.name === name && g.expires > MOCK_NOW)) return json(409, "同名的外接令牌已存在", "conflict");
    const grant: CtxGrant = { id: `ctx_n${grants.length}`, uid: MOCK_ME, triggers: ["mention"], prefix: "hxc_c41d", created: MOCK_NOW, expires: MOCK_NOW + (b.ttlDays ?? Number(settings[CTX_SETTING_TTL] ?? CTX_TTL_DEFAULT_DAYS)) * DAY, ...b, name, kind };
    grants = [...grants, grant];
    const token = `hxc_${"0".repeat(32)}`;
    return { grant, token, prompt: PROMPT(name, token, product) };
  }
  if (path.startsWith(GRANT_BASE)) {
    const id = path.slice(GRANT_BASE.length);
    if (method === "DELETE") {
      grants = grants.filter((g) => g.id !== id);
      return { ok: true };
    }
    const p = body() as CtxGrantPatch;
    grants = grants.map((g) => (g.id === id ? { ...g, mention: p.mention } : g));
    return { grant: grants.find((g) => g.id === id) };
  }
  if (path === PATH_CTX_FILTERS) return { filters };
  if (path.startsWith(FILTER_BASE)) {
    const id = path.slice(FILTER_BASE.length);
    if (method === "DELETE") {
      if (grants.some((g) => g.filter === id)) return json(409, "过滤器还被外接令牌引用, 先改掉那些令牌", "conflict");
      filters = filters.filter((f) => f.id !== id);
      return { ok: true };
    }
    const f = body() as CtxFilter;
    filters = [...filters.filter((x) => x.id !== id), f];
    return { filter: f };
  }
  return undefined;
});

// ?mock=ctx: 我 → 外接令牌 (列表, 过滤器, 实例设置), 颁发在会话输入卡 + 与群成员的 + 里 (#534 #565)
export default function CtxHarness() {
  const loc = useLoc();
  const [ready, setReady] = useState(false);
  useEffect(
    () =>
      void mockSignIn().then(async (ok) => {
        projects.receive({ t: PROJECTS_FRAME, full: MOCK_PROJECTS });
        await chats.loadChats();
        setReady(ok);
      }),
    [],
  );
  return (
    <div className="min-h-screen w-full bg-background">
      {ready && (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-6">
          <CtxPage owner arg={loc.path[1]} />
        </div>
      )}
    </div>
  );
}
