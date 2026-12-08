// 外接令牌页纯逻辑自测: node --import tsx client/web/src/ui/me/ctx/ctx.check.ts (不进应用包)
import { CTX_MASK_TEXT, type CtxFilter, type CtxGrant, type CtxMsg } from "@hx-aioa/protocol";
import { MOCK_CHATS, MOCK_PROJECTS } from "../../../core/projects-mock";
import { EMPTY_DRAFT, NEW_RULE, PRODUCT_INFO, checkIssue, parseTtl, pickProduct, withAction, filterUsers, mentionLabel, previewRows, ruleError, ruleSummary, scopeLabel, scopeOptions, sortGrants } from "./ctx-model";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const opts = scopeOptions(MOCK_PROJECTS, MOCK_CHATS);
ok(opts.workspace.map((o) => o.label).join() === "新手村,HX-OA", "工作区只列我在的, 顺序照视图");
ok(!opts.project.some((o) => o.label === "私聊" || o.label === "运营组") && opts.project.some((o) => o.label === "产品组"), "项目不列内置私聊与待审批");
const req = opts.domain.find((o) => o.label === "需求");
ok(req?.scope.kind === "domain" && req.scope.id === "d:d_req" && req.hint === "产品组", "域的范围 id 带 d: 前缀, 次行是项目");
const room = opts.room.find((o) => o.label === "需求评审");
ok(room?.scope.kind === "room" && room.hint === "产品组" && opts.room.length === MOCK_CHATS.length, "群从我的会话列, 次行是所在项目");
ok(scopeLabel(req!.scope, opts) === "域 产品组 / 需求" && scopeLabel({ kind: "project", id: "j:gone" }, opts) === "项目 j:gone", "范围文案, 看不到的给原 id");

const names: Record<string, string> = { u_xm: "小明", u_xh: "小红", u_xy: "小雨" };
const nameOf = (id: string) => names[id] ?? id;
ok(mentionLabel(undefined, nameOf) === "仅自己" && mentionLabel({ mode: "all" }, nameOf) === "所有人", "老令牌没有 mention 按仅自己");
ok(mentionLabel({ mode: "list", users: ["u_xm", "u_xh", "u_xy"] }, nameOf) === "指定成员 小明, 小红 等 3 人", "指定成员列前两个名字");

const draft = { ...EMPTY_DRAFT, product: "codex" as const, name: "  Codex ", scope: req!.scope };
const good = checkIssue(draft);
const noProduct = checkIssue({ ...draft, product: null });
ok(!noProduct.ok && noProduct.field === "product", "没选产品拦住 (#413)");
ok(good.ok && good.req.product === "codex", "颁发请求带上产品");
ok(pickProduct(EMPTY_DRAFT, "claude").name === PRODUCT_INFO.claude.title, "名称空着时用产品名");
ok(pickProduct(pickProduct(EMPTY_DRAFT, "claude"), "codex").name === "Codex", "名称还是上一个产品名时跟着换");
ok(pickProduct(pickProduct(EMPTY_DRAFT, "claude"), "other").name === "", "换成其他 Agent 清掉自动填的名字");
ok(pickProduct({ ...EMPTY_DRAFT, product: "claude", name: "我的助手" }, "codex").name === "我的助手", "主人改过的名称不动");
ok(good.ok && good.req.name === "Codex" && good.req.mention?.mode === "self" && good.req.ttlDays === undefined && good.req.filter === undefined, "名称去空白, 有效期留空不传");
ok(!checkIssue({ ...draft, name: "字".repeat(33) }).ok && checkIssue({ ...draft, name: "字".repeat(32) }).ok, "名称上限 32 字");
const noScope = checkIssue({ ...draft, scope: null });
ok(!noScope.ok && noScope.field === "scope", "没选范围拦住");
ok(!checkIssue({ ...draft, perms: [] }).ok, "没有权限拦住");
const list = checkIssue({ ...draft, mode: "list", users: [] });
ok(!list.ok && list.field === "mention", "指定成员不能空");
const listed = checkIssue({ ...draft, mode: "list", users: ["u_xm"], filter: "f1", ttl: "30" });
ok(listed.ok && listed.req.mention?.users?.join() === "u_xm" && listed.req.filter === "f1" && listed.req.ttlDays === 30, "名单, 过滤器, 有效期带上");
ok(!checkIssue({ ...draft, ttl: "366" }).ok && !checkIssue({ ...draft, ttl: "1.5" }).ok && checkIssue({ ...draft, ttl: "365" }).ok, "有效期 1 到 365 的整数");
ok(parseTtl(" 30 ") === 30 && parseTtl("1") === 1 && parseTtl("365") === 365, "默认有效期: 1 到 365 的整数可存");
ok(["", "0", "366", "1.5", "-3", "abc"].every((s) => parseTtl(s) === null), "默认有效期: 空, 0, 超上限, 小数, 负数, 非数字都拒");

const NOW = 1_000_000;
const g = (id: string, expires: number, filter?: string): CtxGrant => ({ id, name: id, uid: "u_hx", kind: "local", scope: { kind: "room", channel: "1001" }, perms: ["read"], triggers: ["mention"], prefix: "hxc_ab", created: 0, expires, ...(filter ? { filter } : {}) });
ok(sortGrants([g("old", NOW - 1), g("late", NOW + 9), g("soon", NOW + 1)], NOW).map((x) => x.id).join() === "soon,late,old", "有效的按到期排, 过期垫底");
ok(filterUsers("f1", [g("a", NOW, "f1"), g("b", NOW)]).map((x) => x.id).join() === "a", "找出引用过滤器的令牌");

const roomOf = (c: string) => MOCK_CHATS.find((x) => x.channel === c)?.title ?? c;
ok(ruleSummary({ when: { from: ["u_xm"], rooms: ["1001"] }, do: "mask" }, nameOf, roomOf) === "来自 小明 在 需求评审 · 屏蔽正文", "规则一句话");
ok(ruleSummary({ when: {}, do: "redact", pattern: "\\d{11}" }, nameOf, roomOf) === "全部消息 · 打码片段 /\\d{11}/", "没有条件是全部消息");
ok(ruleError({ when: {}, do: "alias", as: " " }) !== "" && ruleError({ when: { text: "(" }, do: "drop" }).startsWith("正则写错了") && ruleError({ when: { rooms: ["1001"] }, do: "drop" }) === "", "规则必填与正则校验");
ok(ruleError(NEW_RULE) !== "" && ruleError({ when: { text: ".*" }, do: "mask" }) !== "" && ruleError({ when: {}, do: "redact", pattern: "x*" }) !== "", "没有条件的新规则存不了 (#398)");

const red = withAction({ when: { rooms: ["1001"] }, do: "mask", with: "[略]" }, "redact");
ok(red.do === "redact" && red.pattern === "" && red.with === "[略]" && red.when.rooms?.[0] === "1001", "换成打码保留条件与替换文字");
const al = withAction(red, "alias");
ok(al.do === "alias" && al.as === "" && !("with" in al) && withAction(al, "drop").do === "drop", "换成换名字丢掉替换文字");

const msg = (seq: number, from: string, text: string): CtxMsg => ({ seq, ts: seq, room: "1001", from, name: nameOf(from), kind: "text", text });
const filter: CtxFilter = { id: "f1", name: "示例", v: 1, rules: [{ when: { from: ["u_xh"] }, do: "drop" }, { when: { text: "密码" }, do: "mask" }, { when: { from: ["u_xm"] }, do: "alias", as: "同事 A" }] };
const rows = previewRows([msg(1, "u_xm", "看下 #230"), msg(2, "u_xh", "我也看"), msg(3, "u_xy", "密码是 123")], filter);
ok(rows.length === 3 && rows[0]!.after?.name === "同事 A" && rows[1]!.after === null, "alias 换名, drop 的 after 为 null");
ok(rows[2]!.after?.text === CTX_MASK_TEXT && rows[2]!.after.masked === true, "mask 命中显示 [已屏蔽]");
ok(previewRows([msg(1, "u_xm", "x")], null)[0]!.after?.text === "x", "不选过滤器原样");

console.log(`外接令牌页自测通过 ${n} 项`);
