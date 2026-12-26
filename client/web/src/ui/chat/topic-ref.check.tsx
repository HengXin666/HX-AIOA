// 消息正文里 议题#号 的胶囊自测 (#1782; #1838 默认 分类 + 短标题, 悬浮卡): node --import tsx client/web/src/ui/chat/topic-ref.check.tsx (不进应用包)
import { renderToStaticMarkup } from "react-dom/server";
import { topicRefs } from "../../core/topic-refs";
import { KitTopicRef } from "../kit";
import { MessageText } from "./MessageText";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const html = (t: string) => renderToStaticMarkup(<MessageText text={t} />);
const pills = (t: string) => html(t).match(/class="aioa-topicref /g)?.length ?? 0;

ok(pills("议题#24890") === 0 && html("议题#24890").includes("议题#24890"), "还没查到时原样文字, 不画胶囊");
topicRefs.prime(
  [
    { id: 24890, room: "100008", title: "议题引用可点击跳转+状态图标·格式先图例", status: "open" },
    { id: 24685, room: "100008", title: "Agent 工作中控件统一", status: "done" },
    { id: 24102, room: "100008", title: "旧版待办同步", status: "dropped" },
  ],
  [99999],
);
const b = html("这个先看议题#24890, 跟 议题 #24685 是一类问题");
ok(pills("这个先看议题#24890, 跟 议题 #24685 是一类问题") === 2, "两个号都画成胶囊, 中间隔一个空格也认");
ok(b.includes('href="#/chat/100008/topic/24890"') && b.includes('data-point="ui.chat.message.topicref"'), "点了进议题页, 挂切点");
ok(!b.includes(">#24890<") && b.includes(">议题引用可点击跳转+状态图标<") && b.includes('data-tag="改进"') === false && b.includes("aioa-topicref-tag"), "默认 分类 + 短标题: 不写号, 标题取第一个分隔符前");
ok(b.includes("text-sem-info") && b.includes("text-sem-success"), "进行中与已结图标颜色不同");
ok(html("议题#24102").includes("line-through"), "放弃的加删除线");
ok(pills("议题#99999") === 0 && html("议题#99999").includes("议题#99999") && !html("议题#99999").includes("href"), "不存在或看不到: 原样文字, 不可点");
for (const s of ["#24890", "PR #1615", "议题#24890.3", "议题#24890-2", "议题#0", "议题#024890", "议题#24890abc", "`议题#24890`", "```\n议题#24890\n```", "[议题#24890](https://a.com)"])
  ok(pills(s) === 0, `不认: ${s}`);
ok(pills("@小明 看议题#24890") === 1 && html("@小明 看议题#24890").includes("aioa-mention"), "和 @ 同一段各认各的");
ok(pills("**议题#24890**") === 1, "粗体里也认");
// 版式 (外观 → 议题引用): 默认 分类 + 短标题; 分类点; 胶囊带号与标题, 紧凑只有图标与号, 文字链写 议题#号 不画框 (后三种照 #1782)
const R = { id: 24890, room: "100008", title: "议题引用可点击跳转" as string, status: "open" as const };
const look = (l: "tag" | "dot" | "pill" | "compact" | "link", v: typeof R | (typeof R & { tag: string }) = R) => renderToStaticMarkup(<KitTopicRef value={v} href="#/x" look={l} />);
ok(b.includes('data-ref-look="tag"'), "正文默认用 分类 + 短标题");
ok(look("tag", { ...R, title: "fix(web): 群聊换行被吞, 长消息挤成一段" }).includes('data-tag="修复"') && look("tag", { ...R, title: "fix(web): 群聊换行被吞, 长消息挤成一段" }).includes(">群聊换行被吞<"), "分类按前缀推断, 短标题去掉前缀");
ok(look("tag", { ...R, tag: "文档" }).includes('data-tag="文档"'), "自己打的分类优先");
ok(look("tag").includes('data-tag="未分类"'), "推不出是 未分类");
ok(look("dot", { ...R, title: "feat: 新东西" }).includes('data-tag="新增"') === false && look("dot", { ...R, title: "feat: 新东西" }).includes(">新增<") && look("dot").includes("rounded-full"), "分类点: 色点 + 分类名 + 短标题");
const withCard = renderToStaticMarkup(<KitTopicRef value={R} href="#/x" card={<b>卡</b>} />);
ok(!withCard.includes("title=") && !withCard.includes(">卡<"), "给了悬浮卡: 不再给原生 title, 卡在悬浮前不进页面");
ok(look("pill").includes("议题引用可点击跳转") && look("pill").includes("rounded-full"), "胶囊: 图标 + 号 + 标题");
ok(!look("compact").includes(">议题引用可点击跳转<") && look("compact").includes(">#24890<") && look("compact").includes("rounded-full"), "紧凑: 只有图标与号, 标题在悬停提示");
ok(look("link").includes("议题#24890</a>") && look("link").includes("underline") && !look("link").includes("rounded-full"), "文字链: 写 议题#号, 下划线, 不画框");
console.log(`topic-ref.check: ${n} 项通过`);
