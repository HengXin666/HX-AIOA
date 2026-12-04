import { renderPrompt, type PromptId } from "@hx-aioa/protocol";
import { PROMPT_DEFAULTS } from "./defaults";

// 提示词的生效正文: 有覆盖用覆盖, 否则默认; 单测与没有 Core 的地方用默认
export type PromptBook = { text(id: PromptId): string };
export const DEFAULT_BOOK: PromptBook = { text: (id) => PROMPT_DEFAULTS[id] };

/** 取生效正文并代入变量。 */
export const say = (book: PromptBook, id: PromptId, vars: Record<string, string> = {}): string => renderPrompt(book.text(id), vars);
