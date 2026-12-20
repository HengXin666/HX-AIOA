import { CONNECT_PARTS_PROMPT, connectRouteOfPrompt, promptDef, type PromptId } from "@hx-aioa/protocol";
import { say, type PromptBook } from "./book";
import { sayConnect } from "./connect";

// 接入语的登录保证 (#693): 必填变量放宽后改由渲染结果把关, 带凭据的接入语渲染出来必须有登录命令和那份密钥或令牌
// key: 群接入 (hxaioa login 群密钥); token: 外接机器人 (hxaioa ctx login 外接令牌)
type Cred = { name: "key" | "token"; probe: string; login: string; label: string };
const KEY: Cred = { name: "key", probe: "hxk_guard_probe", login: "hxaioa login", label: "群密钥" };
const TOKEN: Cred = { name: "token", probe: "hxc_guard_probe", login: "hxaioa ctx login", label: "外接令牌" };
const NEEDS: Readonly<Partial<Record<PromptId, Cred>>> = {
  "setup-new": KEY,
  "push-setup-new": KEY,
  "ctx-grant": TOKEN,
  "ctx-connect-claude": TOKEN,
  "ctx-connect-codex": TOKEN,
  "ctx-connect-dsh": TOKEN,
  "ctx-connect-omp": TOKEN,
  "cloud-user": TOKEN,
};

function render(book: PromptBook, id: PromptId, cred: Cred): string {
  const vars = Object.fromEntries((promptDef(id)?.vars ?? []).map((x) => [x.name, x.sample]));
  vars[cred.name] = cred.probe;
  const route = connectRouteOfPrompt(id);
  return route ? sayConnect(book, id, route, vars, { feed: true }) : say(book, id, vars);
}

/** 存 id 的覆盖 text 之后, 受影响的每份带凭据接入语是否还有登录行; 有问题返回原因。片段 connect-parts 影响全部。 */
export function checkLogin(book: PromptBook, id: PromptId, text: string): string | null {
  const ids = id === CONNECT_PARTS_PROMPT ? (Object.keys(NEEDS) as PromptId[]) : NEEDS[id] ? [id] : [];
  const next: PromptBook = { text: (x) => (x === id ? text : book.text(x)) };
  for (const p of ids) {
    const cred = NEEDS[p]!;
    const ok = render(next, p, cred).split("\n").some((l) => l.includes(cred.login) && l.includes(cred.probe));
    if (!ok) return `${promptDef(p)?.title ?? p} 渲染后没有登录命令 "${cred.login} ... {{${cred.name}}}", ${cred.label}会丢; 保留 {{setupPart}} 或自己写一行登录`;
  }
  return null;
}
