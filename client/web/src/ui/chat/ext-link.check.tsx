// 消息正文里外部链接胶囊的自测 (#1852): node --import tsx client/web/src/ui/chat/ext-link.check.tsx (不进应用包)
import { renderToStaticMarkup } from "react-dom/server";
import { appearance } from "../../core/appearance";
import { extTitles } from "../../core/ext-links";
import { KitExtLink, KitExtLinkCard } from "../kit";
import { extLinkOf } from "@hx-aioa/protocol";
import { MessageText } from "./MessageText";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
// 自测在 node 里跑, 外观存不了本机就只在内存里
const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) };
const html = (t: string, extLinks = true) => renderToStaticMarkup(<MessageText text={t} extLinks={extLinks} />);
const pills = (t: string, extLinks = true) => html(t, extLinks).match(/class="aioa-extlink /g)?.length ?? 0;
const PR = "https://github.com/HengXin666/HX-AIOA/pull/1836";

const a = html(`实现合进了 ${PR}`);
ok(pills(`实现合进了 ${PR}`) === 1 && a.includes(">HX-AIOA #1836<"), "裸链接默认画胶囊, 短名 HX-AIOA #1836");
ok(a.includes(`href="${PR}"`) && a.includes('data-point="ui.chat.message.link"') && a.includes('target="_blank"'), "href 仍是原 URL, 新标签页打开, 挂切点");
ok(!a.includes("aioa-extlink-sub"), "本机没有标题时不补");
extTitles.prime([{ key: "gh:HengXin666/HX-AIOA#1836", title: "feat(prompts): 设置里可选特化模型, B 模型只重写一步", state: "open" }]);
const b = html(`看 ${PR}`);
ok(b.includes("设置里可选特化模型") && !b.includes("feat(prompts)"), "本机有标题时胶囊带上, 去掉约定式前缀");
ok(html("看 [这个 PR](https://github.com/HengXin666/HX-AIOA/pull/1836)").includes(">这个 PR<"), "作者写了链接文字就用作者的文字");
ok(html("正则看 https://github.com/HengXin666/HX-AIOA/blob/main/protocol/src/v1/topic-ref.ts#L7").includes(">topic-ref.ts:7<"), "文件链接: 文件名 + 行号");
ok(html("看 https://deepwiki.com/HengXin666/HX-AIOA").includes(">deepwiki.com/HengXin666/HX-AIOA<"), "未知站点: 域名 + 路径");
for (const s of ["`https://github.com/HengXin666/HX-AIOA/pull/1836`", "```\nhttps://github.com/HengXin666/HX-AIOA/pull/1836\n```"]) ok(pills(s) === 0, `代码里的网址原样: ${s}`);
ok(pills(`看 ${PR}`, false) === 0 && html(`看 ${PR}`, false).includes(`>${PR}<`), "第二期入口 (extLinks=false) 照旧画原文");
// 版式: 紧凑没有标题, 文字链有下划线不画框, 原样网址与改前一样
appearance.set({ extLink: "compact" });
ok(pills(`看 ${PR}`) === 1 && !html(`看 ${PR}`).includes("设置里可选特化模型"), "紧凑: 只有图标与短名, 标题在悬浮卡");
appearance.set({ extLink: "link" });
ok(html(`看 ${PR}`).includes("underline") && !html(`看 ${PR}`).includes("rounded-full"), "文字链: 下划线, 不画框");
appearance.set({ extLink: "raw" });
ok(pills(`看 ${PR}`) === 0 && html(`看 ${PR}`).includes(`>${PR}<`), "原样网址: 与改前一样画整条");
appearance.set({ extLink: null, extLinkTitle: false });
ok(!html(`看 ${PR}`).includes("设置里可选特化模型"), "关掉 胶囊带标题 后不带");
appearance.reset();
// #1991: 作者写的链接文字伪装不了站点, 三种版式都跟灰字真实域名; 裸链接与本站链接不多出域名
const FAKE = "看 [HX-AIOA #1836](https://evil.example/login)";
const host = (t: string) => html(t).includes('data-extlink-host="">evil.example<');
for (const look of ["pill", "compact", "link"] as const) {
  appearance.set({ extLink: look });
  ok(host(FAKE), `${look}: 带链接文字的未知站点露出 evil.example`);
}
appearance.reset();
ok(!html(`看 ${PR}`).includes("data-extlink-host"), "裸链接不多出域名");
ok(html("看 [这个 PR](https://github.com/HengXin666/HX-AIOA/pull/1836)").includes('data-extlink-host="">github.com<'), "已知站点带文字也露域名");
const RAW = "HTTPS://GitHub.com/HengXin666/HX-AIOA/pull/1836";
ok(extLinkOf(RAW)!.url === RAW, "url 是消息里的原文 (复制与打开用它)");
const v = extLinkOf("https://deepwiki.com/HengXin666/HX-AIOA")!;
const card = renderToStaticMarkup(<KitExtLinkCard value={v} />);
ok(card.includes("未知站点: 只有域名与路径") && card.includes("deepwiki.com") && !card.includes("标题"), "详情卡: 未知站点只有域名与路径");
ok(!renderToStaticMarkup(<KitExtLink value={v} card={<b>卡</b>} />).includes(">卡<"), "悬浮卡悬浮前不进页面");
console.log(`ext-link.check: ${n} 项通过`);
