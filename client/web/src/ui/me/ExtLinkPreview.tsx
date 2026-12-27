import { extLinkOf, type ExtLink } from "@hx-aioa/protocol";
import type { ExtLinkPrefs } from "../../core/appearance";
import { KitExtLink, KitExtLinkCard } from "../kit";

// 外观 → 外部链接 的预览 (#1852): 用真实链接按选中的版式画一条别人的消息和一条自己的 (蓝气泡); #1836 带本机标题演示 "打开过 GitHub 页", #1782 不带;
// 悬浮任一个看详情卡 (开关关掉就不出); 只看不跳转, 不发请求
const SELF = ["aioa.woa.qzz.io"];
const L = (url: string): ExtLink => extLinkOf(url, SELF)!;
const PR = L("https://github.com/HengXin666/HX-AIOA/pull/1836");
const ISSUE = L("https://github.com/HengXin666/HX-AIOA/issues/1782");
const FILE = L("https://github.com/HengXin666/HX-AIOA/blob/main/protocol/src/v1/topic-ref.ts#L7");
const DOC = L("https://developers.cloudflare.com/durable-objects/");
const WEB = L("https://deepwiki.com/HengXin666/HX-AIOA");
const GROUP = { ...L("https://aioa.woa.qzz.io/#/chat/100008"), short: "UI/UX产研大群" };
const TITLES: Record<string, string> = { [PR.url]: "feat(prompts): 设置里可选特化模型, B 模型只重写一步, 加关联面门禁" };
const stay = (e: { preventDefault(): void }) => e.preventDefault();

export function ExtLinkPreview({ prefs }: { prefs: ExtLinkPrefs }) {
  if (prefs.look === "raw")
    return (
      <div className="flex flex-col gap-2 rounded-md border border-sem-border p-3 text-sm" data-testid="extlink-preview">
        <div className="w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 leading-relaxed break-all text-foreground">
          需求在 <span className="text-brand underline">{ISSUE.url}</span> , 实现合进了 <span className="text-brand underline">{PR.url}</span>
        </div>
        <span className="text-xs text-sem-text-muted">原样网址: 与改前一样画整条网址</span>
      </div>
    );
  const look = prefs.look;
  const one = (v: ExtLink) => {
    const title = prefs.title ? TITLES[v.url] : undefined;
    return <KitExtLink value={v} look={look} title={title} state={title ? "open" : undefined} onOpen={stay} card={prefs.card ? <KitExtLinkCard value={v} title={TITLES[v.url]} from="打开过的 GitHub 页 (本机)" /> : undefined} />;
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-sem-border p-3 text-sm" data-testid="extlink-preview">
      <div className="w-fit max-w-[85%] rounded-lg bg-muted px-3 py-2 leading-relaxed text-foreground">
        需求在 {one(ISSUE)} , 实现合进了 {one(PR)} ; 正则看 {one(FILE)} , DO 看 {one(DOC)} , 概览 {one(WEB)}
      </div>
      <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 leading-relaxed text-primary-foreground">
        收到, {one(PR)} 我看下, 讨论挪到 {prefs.site ? one(GROUP) : <span className="underline">{GROUP.url}</span>} 了
      </div>
      <span className="text-xs text-sem-text-muted">{prefs.card ? "悬浮任一个看链接详情; " : ""}全在本机算, 不发请求, 消息里存的仍是原网址</span>
    </div>
  );
}
