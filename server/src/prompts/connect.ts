import { CONNECT_PARTS_PROMPT, CONNECT_SPECS, type ConnectPartVar, type ConnectRoute, type PromptId } from "@hx-aioa/protocol";
import { say, sayPart, type PromptBook } from "./book";

// 接入语骨架 (#693, 切点 prompt.render 的 core:): 按接法表挑 connect-parts 的几节渲染成五段, 再填进生效的模板 (默认只是骨架, 主人改过的旧正文照旧用原变量)

// feed: 群按信息流展示, 只有带 feed 的接法用得上
export type ConnectOpts = { feed?: boolean };

/** 五段的正文: 身份, 任务 (没写为空), 安装与登录, 接法, 保持最新。 */
export function connectParts(book: PromptBook, route: ConnectRoute, vars: Record<string, string>, o: ConnectOpts = {}): Record<ConnectPartVar, string> {
  const spec = CONNECT_SPECS[route];
  const part = (key: string) => sayPart(book, CONNECT_PARTS_PROMPT, key, vars).trim();
  const modes = spec.modes.filter((m) => m !== "feed" || o.feed).map(part).filter(Boolean);
  return { identity: part(spec.identity), taskPart: vars.task?.trim() ? part("task") : "", setupPart: part("setup"), modePart: modes.join("\n\n"), keepPart: part("keep") };
}

/** 去掉空段留下的多余空行与行尾空白。 */
export const tidy = (s: string): string => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** 按接法渲染一份接入语: 变量照旧给全, 再加上五段。 */
export const sayConnect = (book: PromptBook, id: PromptId, route: ConnectRoute, vars: Record<string, string>, o: ConnectOpts = {}): string => tidy(say(book, id, { ...vars, ...connectParts(book, route, vars, o) }));
