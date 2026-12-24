// hxaioa ctx register | handoff (#877): 带 register 权限的令牌给云 Agent 自助接入 (服务端切点 agent.register.*), 交接包读写 (agent.handoff.*)
import { PATH_CTX } from "./ctx-listen.mjs";
import { ApiError, call } from "./http.mjs";
import { PATH_CTX_REGISTER as PATH_REGISTER, PATH_CTX_HANDOFF as PATH_HANDOFF } from "./paths.gen.mjs";

// 来源 protocol/src/v1/agent-handoff.ts PATH_CTX_REGISTER / PATH_CTX_HANDOFF / HANDOFF_PARTS / HANDOFF_PART_LABEL
export { PATH_REGISTER };
export { PATH_HANDOFF };
const PARTS = [
  ["progress", "当前进度"],
  ["conclusions", "关键结论"],
  ["todos", "待办"],
  ["memory", "长期记忆"],
];
const SET_HINT = "用法: hxaioa ctx handoff set [--progress 文字] [--conclusions 文字] [--todos 文字] [--memory 文字] (只改给了的段, 给空字符串清掉那段)";

const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);

/** 交接包给人读: 有内容的段, 段名作小标题; 全空写一句。 */
export function handoffText(h) {
  const parts = PARTS.filter(([k]) => h[k]?.trim()).map(([k, label]) => `## ${label}\n${h[k].trim()}`);
  if (!parts.length) return "(交接包是空的: 用 hxaioa ctx handoff set 记下进度, 结论和待办)";
  return `${parts.join("\n\n")}\n\n(更新于 ${new Date(h.updated).toISOString().slice(0, 16).replace("T", " ")} UTC)`;
}

const groupText = (g) => [g.project, g.purpose, g.account].join(" · ");

/** ctx 子命令; save(name, patch) 写配置档。 */
export function handoffSub(ready, save) {
  return {
    async register(p, v) {
      if (!v.name) throw new ApiError(0, "用法: hxaioa ctx register --name <名字> [--purpose 用途] [--project 项目] [--account 宿主/账号] [--room 群] [--save 档]");
      const body = { name: v.name, ...(v.purpose ? { purpose: v.purpose } : {}), ...(v.project ? { project: v.project } : {}), ...(v.account ? { account: v.account } : {}), ...(v.room ? { room: v.room } : {}) };
      const r = await call(ready(p), "POST", PATH_REGISTER, body);
      // 自助接入: 默认把本档换成新令牌 (拿着接人令牌的 Agent 变成新接入的自己); --save 存到别的档, 本档不动
      const target = v.save || p.name;
      save(target, { server: p.server, token: r.token, id: r.grant.id, name: r.grant.name, cursor: undefined, trigger: undefined });
      if (v.json) return out(JSON.stringify(r, null, 2));
      out(`已接入: ${r.grant.name} (ctx:${r.grant.id}), 分组 ${groupText(r.group)}\n令牌已存进档 ${target}${target === p.name ? " (本档原来的接人令牌已换下)" : ""}; 第一次用它时群里会出现 "已接入"\n令牌: ${r.token}`);
    },
    async handoff(p, v, [op]) {
      if (op && op !== "set") throw new ApiError(0, SET_HINT);
      if (!op) {
        const h = await call(ready(p), "GET", PATH_HANDOFF);
        return out(v.json ? JSON.stringify(h, null, 2) : handoffText(h));
      }
      const patch = Object.fromEntries(PARTS.filter(([k]) => typeof v[k] === "string").map(([k]) => [k, v[k]]));
      if (!Object.keys(patch).length) throw new ApiError(0, SET_HINT);
      const h = await call(ready(p), "PUT", PATH_HANDOFF, patch);
      out(v.json ? JSON.stringify(h, null, 2) : `已存交接包 (${Object.keys(patch).map((k) => PARTS.find(([x]) => x === k)[1]).join(", ")}); 换对话或换人接手时会带给下一位`);
    },
  };
}
