// 项目内列表纯逻辑自测: node --import tsx client/web/src/ui/chat-list/layout.check.ts (不进应用包)
import { DM_PROJECT_ID, type ChatMeta } from "@hx-aioa/protocol";
import { MOCK_CHATS, MOCK_PROJECTS } from "../../core/projects-mock";
import { layoutList, scopeOf, type Entry, type Filter } from "./layout";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NONE: Filter = { unread: false, q: "" };
const order = (c: ChatMeta) => c.updated;
const lay = (scope: ReturnType<typeof scopeOf>, f: Filter = NONE, pinsOpen = false) => layoutList(scope, f, order, () => false, () => true, pinsOpen);
const shape = (es: Entry[]) => es.map((e) => (e.kind === "conv" ? e.c.channel : e.kind === "domain" ? `${e.domain.name}[${e.rows.map((c) => c.channel).join()}]` : "fold")).join(" ");
const channels = (s: ReturnType<typeof scopeOf>) => s.rows.map((c) => c.channel).sort().join();

const product = scopeOf(MOCK_PROJECTS, "j:product", MOCK_CHATS);
ok(channels(product) === "1001,1002,1003,1004", "产品组只含它自己的群");
ok(product.joined && product.manage, "产品组: 已加入, 能管理 (照搬服务端 manage)");
ok(shape(lay(product)) === "1001 1002 1003 1004", "域并入项目 (#2426): 置顶在上, 其余按最近平铺, 导航里没有域行");

const dm = scopeOf(MOCK_PROJECTS, DM_PROJECT_ID, MOCK_CHATS);
ok(dm.rows.length === 2 && dm.rows.every((c) => c.kind === "dm") && dm.domains.length === 0, "私聊项目只有单聊");

const qa = scopeOf(MOCK_PROJECTS, "j:qa", MOCK_CHATS);
ok(!qa.joined && qa.rows.map((c) => c.title).join() === "回归测试,测试周报", "未加入的项目用服务端给的群名补行");
ok(shape(lay(qa)) === "1201 1202", "原来在域里的群也直接挂在项目下");

const all = [product, dm, qa, scopeOf(MOCK_PROJECTS, "j:dev", MOCK_CHATS), scopeOf(MOCK_PROJECTS, "j:mine", MOCK_CHATS)];
ok(!all.some((s) => s.rows.some((c) => c.channel === "1401")), "不在任何项目里的群不出现在任何项目");
ok(scopeOf(MOCK_PROJECTS, "j:gone", MOCK_CHATS).rows.length === 0, "项目没了就是空列表");

const tagged = lay(product, { ...NONE, channels: new Set(["1002", "1101"]) });
ok(shape(tagged) === "1002", "标签只筛当前项目, 别的项目的群不出现");
ok(shape(lay(product, { ...NONE, q: "x" })) === "1001 1002 1003 1004", "搜索时不分域, 命中的直接列");

const many: ChatMeta[] = MOCK_CHATS.map((c) => (c.channel.startsWith("110") ? { ...c, pinned: true } : c));
const dev = scopeOf(MOCK_PROJECTS, "j:dev", many);
ok(shape(lay(dev)).startsWith("1101 1102 1103 fold"), "置顶超过 3 个折叠");
ok(lay(dev, NONE, true).filter((e) => e.kind === "conv").length === 5, "展开后全列出");

console.log(`layout.check: ${n} 项通过`);
