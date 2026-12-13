import { Badge } from "@hx/ui/ui/badge";
import { Send } from "lucide-react";
import type { Message } from "../../../../core/chats";
import { feedEntries } from "../../../../core/feed-items";
import { KitBlock, KitNotice, KitPage, KitRow, KitRowGroup, KitTable } from "../../../kit";
import { HtmlCard } from "../../../MessageParts";
import { FeedCard } from "../FeedView";
import { FD_TAGS, messagesOf, SAMPLE, SENDER_ITEM } from "./fd-mock";

// 原型 (#663): 推送方发卡片前先看两端效果和兼容问题; Web 用真卡片件, 安卓见原生截图
const NARROW = 320;
const WIDE = 560;
const SAMPLE_HTML = `<h3>限时 99 元</h3><p>首年特价, 名额有限。</p><script>countdown()</script>${"<p>活动细则 ...</p>".repeat(12)}`;

type Check = { item: string; level: "ok" | "warn" | "reject"; web: string; android: string; note: string };
const CHECKS: Check[] = [
  { item: "标签 deal", level: "ok", web: "福利", android: "福利", note: "在本群标签表里" },
  { item: `摘要 ${SENDER_ITEM.summary?.length ?? 0} 字`, level: "warn", web: "截到 4 行", android: "截到 4 行", note: "两端都只露 4 行, 后半句 (续费 6 倍) 看不到; 要紧的放前面" },
  { item: `标题 ${SENDER_ITEM.title.length} 字`, level: "warn", web: "整行显示", android: "最多 3 行", note: "安卓手机宽度约 2 行半, 再长会被截" },
  { item: "链接 2 个", level: "ok", web: "露第 1 个 +1", android: "露第 1 个 +1", note: "上限 4 个" },
  { item: "data.html", level: "reject", web: "iframe 高 256, 不跑脚本", android: "点开看, 限高", note: "信息流群拒收外接 Agent 的 HTML (422 feed_required), 改发 feed 条目" },
  { item: "暗色主题", level: "warn", web: "iframe 白底", android: "跟随主题", note: "截图所见: HTML 卡片在暗色下仍是白底, 和信息流卡片不一致" },
  { item: "<script>", level: "reject", web: "沙箱不执行", android: "不执行", note: "倒计时之类的动态内容画不出来" },
];
const LEVEL = { ok: { text: "通过", dot: "success" }, warn: { text: "注意", dot: "warning" }, reject: { text: "会被拒", dot: "destructive" } } as const;

export function SenderPreview() {
  const e = feedEntries(messagesOf("fd-sender", [{ seq: 1, source: "某福利机器人", items: [SENDER_ITEM], ago: 3 }]) as unknown as Message[])[0]!;
  return (
    <KitPage title="推送方预览" sub={`看卡片在两端长什么样, 发之前先查兼容 (原型, ${SAMPLE}数据)`} icon={<Send />}>
      <KitBlock title="Web 信息流" hint={`真卡片件 (FeedCard), 列宽在 ${NARROW} 到 ${WIDE} 之间, 下面是两头`}>
        <div className="flex flex-wrap items-start gap-4">
          <div style={{ width: NARROW }}>
            <FeedCard e={e} tags={FD_TAGS} />
          </div>
          <div style={{ width: WIDE }}>
            <FeedCard e={e} tags={FD_TAGS} />
          </div>
        </div>
      </KitBlock>
      <div className="grid gap-4 [grid-template-columns:minmax(0,1fr)_minmax(0,1fr)]">
        <KitBlock title="同一份内容发成 HTML 卡片" hint="非信息流群才收; 信息流群直接拒收">
          <HtmlCard html={SAMPLE_HTML} />
          <KitNotice tone="danger" title="这条在信息流群会被拒收">
            外接 Agent 往信息流群发 data.html 返回 422 feed_required, 错误里附推送格式; 群主自己发的不拦。
          </KitNotice>
        </KitBlock>
        <KitBlock title="安卓怎么画" hint="原生 FeedItemCard, 手机宽度 412dp; 截图见安卓原型图">
          <KitRowGroup>
            <KitRow title="标题" sub="15sp 半粗, 最多 3 行, 超出省略" value="3 行" />
            <KitRow title="摘要" sub="13sp, 最多 4 行; 和 Web 一样截在第 4 行" value="4 行" />
            <KitRow title="要做" sub="单独一块淡底, 带待办图标, 不截断" value="整段" />
            <KitRow title="链接" sub="右下角只露第一个, 胶囊最宽 140dp, 其余写 +N" value="1 + N" />
            <KitRow title="HTML" sub="卡片上只显示摘要, 点开才在底部弹层里看 (限高 4000dp)" value="点开" />
          </KitRowGroup>
        </KitBlock>
      </div>
      <KitBlock title="兼容检查" count={CHECKS.filter((c) => c.level !== "ok").length} danger hint="安卓卡片是原生画的, 对照图见安卓截图">
        <KitTable
          cols={["项", "结果", "Web", "安卓", "说明"]}
          rows={CHECKS.map((c) => [
            c.item,
            <Badge key={c.item} variant="outline" dot={LEVEL[c.level].dot}>
              {LEVEL[c.level].text}
            </Badge>,
            c.web,
            c.android,
            <span key={`${c.item}-n`} className="whitespace-normal text-muted-foreground">
              {c.note}
            </span>,
          ])}
        />
      </KitBlock>
    </KitPage>
  );
}
