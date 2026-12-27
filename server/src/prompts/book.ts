import { renderPrompt, renderSection, type AgentKind, type AgentProduct, type PromptId } from "@hx-aioa/protocol";
import { PROMPT_DEFAULTS } from "./defaults";

// 提示词的生效正文: 有覆盖用覆盖, 否则默认; 单测与没有 Core 的地方用默认
// forAgent: 按厂商取 (#2049, PromptStore 有); 单测里的假书没有就用它自己
export type PromptBook = { text(id: PromptId): string; forAgent?(g: { kind: AgentKind; product?: AgentProduct | undefined }): PromptBook };
export const DEFAULT_BOOK: PromptBook = { text: (id) => PROMPT_DEFAULTS[id] };

/** 发给这个 Agent 的那本: 按它的种类与产品 (厂商) 取模型 (#2049)。 */
export const agentBook = (book: PromptBook, g: { kind: AgentKind; product?: AgentProduct | undefined }): PromptBook => book.forAgent?.(g) ?? book;

/** 取生效正文并渲染 (条件与变量)。 */
export const say = (book: PromptBook, id: PromptId, vars: Record<string, string> = {}): string => renderPrompt(book.text(id), vars);

/** 取分节文档里的一节并渲染。 */
export const sayPart = (book: PromptBook, id: PromptId, key: string, vars: Record<string, string> = {}): string => renderSection(book.text(id), key, vars);
