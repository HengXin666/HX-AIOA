import { appearance } from "../../core/appearance";
import { extTitles } from "../../core/ext-links";

// 群聊假数据 &extlink (#1852): 正文里的外部链接胶囊, 效果图同一批真实链接; look 换版式; #1836 / #1854 / 运行 带本机标题 (假装打开过 GitHub 页)
type Who = { id: string; name: string };
type Ev = (who: Who, title: string, at: number, extra?: Record<string, unknown>) => unknown;
export function extLinkScenario({ ev, src, ch, me, lin, look }: { ev: Ev; src: (id: string, name: string, type?: string) => Who; ch: string; me: Who; lin: Who; look: string | null }) {
  const neko = src("ctx:ctx_neko", "NeKo-PM", "ctx");
  const kua = src("user:u_kua", "服务端开发-小跨仓");
  extTitles.prime([
    { key: "gh:HengXin666/HX-AIOA#1836", title: "feat(prompts): 设置里可选特化模型, B 模型只重写一步, 加关联面门禁", state: "open" },
    { key: "gh:HengXin666/HX-AIOA#1854", title: "perf(ctx): 命令行等回复挂在 VPS 读副本, 回落长轮询改 Worker 代等", state: "merged" },
    { key: "gh:HengXin666/HX-AIOA/runs/52004526258", title: "notes-gate" },
  ]);
  if (look === "compact" || look === "link" || look === "raw") appearance.set({ extLink: look });
  return [
    ev(lin, "需求在 https://github.com/HengXin666/HX-AIOA/issues/1782 , 实现合进了 https://github.com/HengXin666/HX-AIOA/pull/1836", 3),
    ev(kua, "正则看 https://github.com/HengXin666/HX-AIOA/blob/main/protocol/src/v1/topic-ref.ts#L7 , CI https://github.com/HengXin666/HX-AIOA/actions/runs/52004526258 已过, hxoa 用 https://github.com/HengXin666/hxoa/releases/tag/v2.31.25", 2.5),
    ev(neko, "DO 看 https://developers.cloudflare.com/durable-objects/ , 概览 https://deepwiki.com/HengXin666/HX-AIOA , 别点 [HX-AIOA #1836](https://evil.example/login) ; 代码里的不变: `https://github.com/HengXin666/HX-AIOA/pull/1836`", 1.5),
    ev(me, `收到, https://github.com/HengXin666/HX-AIOA/issues/1852 我补图, 读副本见 https://github.com/HengXin666/HX-AIOA/pull/1854 , 讨论挪到 ${location.origin}/#/chat/${ch} 了`, 0.5),
  ];
}
