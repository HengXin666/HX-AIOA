// hxaioa ctx grant (#1241): 带 register 的令牌管自己接进来的子接入 (服务端切点 agent.grant.delegate): 列出, 改名字 / 范围 / 权限
import { ApiError, call, enc } from "./http.mjs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { PATH_CTX_CHILDREN as PATH_GRANTS } from "./paths.gen.mjs";

// 来源 protocol/src/v1/agent-handoff.ts PATH_CTX_CHILDREN / PATH_CTX_CHILD
export const GRANT_USAGE = `用法:
  hxaioa ctx grant ls [--json]
  hxaioa ctx grant set <令牌 id> [--name 名字] [--scope room:<群>[#议题] | project:j:.. | domain:d:.. | workspace:w:..] [--perms read,send,...] [--json]
  只能管你自己接进来的子接入; 不能改自己, 权限与范围不超过你自己这把令牌`;
const SCOPE_KINDS = ["room", "project", "domain", "workspace"];
const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

/** --scope 的文字写法转成服务端的范围对象; 形状不对直接报用法。 */
export function scopeOf(raw) {
  const s = String(raw);
  const i = s.indexOf(":");
  const kind = s.slice(0, i);
  const rest = s.slice(i + 1);
  if (i <= 0 || !rest || !SCOPE_KINDS.includes(kind)) throw new ApiError(0, `--scope 写法不对: ${s}\n${GRANT_USAGE}`);
  if (kind !== "room") return { kind, id: rest };
  const [channel, topic] = rest.split("#");
  return topic ? { kind, channel, topic: Number(topic) } : { kind, channel };
}

const scopeText = (sc) => (sc.kind === "room" ? `room:${sc.channel}${sc.topic ? `#${sc.topic}` : ""}` : `${sc.kind}:${sc.id}`);
export const grantLine = (g) => `${g.id}  ${g.name}  ${scopeText(g.scope)}  ${g.perms.join(",")}`;

/** 只带给了的项; 一项都没给时报用法, 免得发一个空改动。 */
export function setBody(v) {
  const body = {
    ...(v.name !== undefined ? { name: String(v.name) } : {}),
    ...(v.scope !== undefined ? { scope: scopeOf(v.scope) } : {}),
    ...(v.perms !== undefined ? { perms: String(v.perms).split(",").map((p) => p.trim()).filter(Boolean) } : {}),
  };
  if (!Object.keys(body).length) throw new ApiError(0, GRANT_USAGE);
  return body;
}

export async function grant(cfg, v, [sub, id]) {
  if (sub === "ls") {
    const r = await call(cfg, "GET", PATH_GRANTS);
    return out(v.json ? JSON.stringify(r, null, 2) : r.grants.length ? r.grants.map(grantLine).join("\n") : "(你还没有接进来的子接入)");
  }
  if (sub !== "set" || !id) throw new ApiError(0, GRANT_USAGE);
  const r = await call(cfg, "PATCH", `${PATH_GRANTS}/${enc(id)}`, setBody(v));
  out(v.json ? JSON.stringify(r, null, 2) : `已改 ${grantLine(r.grant)}`);
}
