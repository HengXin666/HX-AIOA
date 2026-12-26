// 群消息 Markdown 正文自测 (#416): node --import tsx client/web/src/ui/chat/message-text.check.tsx (不进应用包)
import { renderToStaticMarkup } from "react-dom/server";
import { MentionNames, MessageText } from "./MessageText";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const html = (t: string) => renderToStaticMarkup(<MessageText text={t} />);
const mention = (name: string) => new RegExp(`<span class="aioa-mention[^"]*" data-point="ui.chat.message.mention">${name}</span>`);

ok(mention("@小明").test(html("@小明 看下")), "@ 提及着色");
ok(mention("@HX").test(html("**粗** 然后 @HX")), "和粗体同一段也认");
ok(!mention("@码").test(html("`@码`")), "行内代码里的 @ 不算");
ok(!html("```\n@x\n```").includes("aioa-mention"), "代码块里的 @ 不算");
ok(!html("[@链接](https://a.com)").includes("aioa-mention"), "链接文字里的 @ 不算");
ok(/<strong[^>]*>粗<\/strong>/.test(html("**粗**")), "粗体");
ok(/<del[^>]*>删<\/del>/.test(html("~~删~~")), "删除线");
ok(/<li[^>]*>一<\/li>/.test(html("- 一\n- 二")), "列表");
ok(/<a href="https:\/\/x\.com\/"[^>]*target="_blank"/.test(html("看 https://x.com")), "裸链接新标签页打开");
ok(html("a@b.com").includes("a@b.com"), "邮箱原样保留");

// #661: @ 到的名字含空格时整段高亮
const named = renderToStaticMarkup(<MessageText text="@Hark 2 @Claude Code 看下" names={["Hark 2", "Claude Code"]} />);
ok(mention("@Hark 2").test(named) && mention("@Claude Code").test(named), "含空格的名字整段着色");
ok(!mention("@Hark").test(named), "不只亮前半截");
ok(mention("@Hark").test(html("@Hark 2 看下")), "没给名字时照旧按空白切");

// #1781: Agent 正文 @ 到人, 两端只亮名字那段 (同安卓 Markdown.kt): 紧跟中文, 带同名序号 #2, 全角 ＠, 紧跟标点
const hx = (t: string) => renderToStaticMarkup(<MessageText text={t} names={["Heng_Xin"]} />);
ok(mention("@Heng_Xin").test(hx("@Heng_Xin验收")) && hx("@Heng_Xin验收").includes("</span>验收"), "名字后紧跟中文只亮名字");
ok(mention("@Heng_Xin#2").test(hx("@Heng_Xin#2 验收")), "同名序号 #2 跟名字一起亮");
ok(mention("@Heng_Xin#2").test(hx("@Heng_Xin#2验收")), "#2 后紧跟中文也只亮到序号");
ok(mention("＠Heng_Xin").test(hx("＠Heng_Xin 看下")), "全角 ＠ 认得的名字");
ok(mention("＠小明").test(html("＠小明 看下")), "全角 ＠ 没给名字也按空白切");
ok(mention("@Heng_Xin").test(hx("@Heng_Xin：好了")) && mention("@小明").test(html("@小明、看下")), "名字后紧跟中文标点只亮名字");
ok(!mention("@Heng_Xin").test(hx("@Heng_Xinabc")), "英文名后接着字母是另一个词");
const ctx = renderToStaticMarkup(<MentionNames.Provider value={["Hark 2"]}><MessageText text="@Hark 2看下" /></MentionNames.Provider>);
ok(mention("@Hark 2").test(ctx), "卡片里的正文段用外层 MentionNames");

// #1822: 段内单个换行照写的分行, 不并成一段; 代码块里的换行不动
const lines = html("第一行\n第二行\n第三行");
ok(/第一行<br\/?>\s*第二行<br\/?>\s*第三行/.test(lines), "单个换行显示成换行");
ok(/<p[^>]*>一<\/p>[\s\S]*<p[^>]*>二<\/p>/.test(html("一\n\n二")), "空行照旧分段");
ok(!html("```\na\nb\n```").includes("<br"), "代码块里不加 <br>");

console.log(`message-text.check: ${n} 项通过`);
