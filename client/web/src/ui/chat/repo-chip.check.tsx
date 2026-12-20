// 群的 Git 仓库胶囊自测 (#845, 切点 ui.chat.header.repo): node --import tsx client/web/src/ui/chat/repo-chip.check.tsx
import { chatRepo, type ChatMeta } from "@hx-aioa/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { withRepo } from "../../core/topic-model";
import { RepoChip, REPO_POINT } from "./RepoChip";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const inherit = { url: "https://github.com/HengXin666/HX-AIOA", from: "hxoa", ws: "HX-AIOA", level: "project" } as const;
const meta = (p: Partial<ChatMeta>): ChatMeta => ({ channel: "1001", updated: 1, ...p });
const html = (m: ChatMeta) => renderToStaticMarkup(<RepoChip repo={chatRepo(m)} point={REPO_POINT.header} />);

const inh = html(meta({ repoInherit: inherit }));
ok(inh.includes(">HengXin666/HX-AIOA<"), "继承的仓库写 owner/name");
ok(inh.includes('href="https://github.com/HengXin666/HX-AIOA"') && inh.includes('target="_blank"'), "点开新窗口去 GitHub");
ok(inh.includes("来自 hxoa 工作区 HX-AIOA (项目)") && inh.includes('data-repo-from="hxoa"'), "悬停写来源");
ok(inh.includes('data-point="ui.chat.header.repo"'), "挂在具名切点上");
const own = html(meta({ repo: "https://github.com/me/mine", repoInherit: inherit }));
ok(own.includes(">me/mine<") && own.includes("本群设置") && !own.includes("HX-AIOA"), "本群填的覆盖继承的");
ok(html(meta({})) === "", "没有仓库不画占位");
ok(withRepo([], chatRepo(meta({ repoInherit: inherit }))?.url)[0]?.url === inherit.url, "开议题自动带进继承的仓库");
console.log(`仓库胶囊自测通过 ${n} 条`);
