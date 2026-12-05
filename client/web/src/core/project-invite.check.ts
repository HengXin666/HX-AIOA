// 项目邀请码自测: node --import tsx client/web/src/core/project-invite.check.ts (不进应用包)
import { inviteOf, inviteText, parseProjectCode } from "./project-invite";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const inv = inviteOf({ code: "hxp_Ab-9_x", project: "j:product", expires: 100, maxUses: 20 });
ok(inv?.code === "hxp_Ab-9_x" && inv.project === "j:product" && inv.maxUses === 20, "认服务端返回");
ok(inviteOf({ code: "hxi_x", project: "j:p" }) === null && inviteOf({ code: "hxp_x", project: "p" }) === null && inviteOf(undefined) === null, "前缀不对或缺字段不认");
const text = inviteText("产品组", inv!);
ok(text === '邀请你加入项目 "产品组": j:product hxp_Ab-9_x', "邀请文字带项目 id 与码");
ok(JSON.stringify(parseProjectCode(text)) === JSON.stringify({ project: "j:product", code: "hxp_Ab-9_x" }), "整段粘贴取回项目 id 与码");
ok(parseProjectCode("  hxp_k1\nj:design ") !== null, "顺序与空白无所谓");
ok(parseProjectCode("hxp_k1") === null && parseProjectCode("j:design") === null, "缺一样就不认");

console.log(`项目邀请码自测通过 ${n} 项`);
