import { MAX_PDATA_BATCH, MAX_PDATA_ROWS, PATH_PDATA_COLL, TODO_COLL, TODO_PLUGIN, todoRowId } from "@hx-aioa/protocol";
import { DEFAULT_BOOK, say, type PromptBook } from "../prompts/book";

// 待办接口说明, 由服务端生成, 插件模板不用重复写; 数据在插件数据 pdata 里 (#101)
export function todoGuide(channel: string, gh = false, book: PromptBook = DEFAULT_BOOK): string {
  const path = PATH_PDATA_COLL.replace("{plugin}", TODO_PLUGIN).replace("{coll}", TODO_COLL);
  const row = `{"channel":"${channel}","title":"...","note":"...","state":"open","prio":2,"src":542,"created":1764000000000}`;
  const vars = { plugin: TODO_PLUGIN, coll: TODO_COLL, id: todoRowId(channel, "t-542"), row, path, channel, batch: String(MAX_PDATA_BATCH), maxRows: String(MAX_PDATA_ROWS) };
  const text = say(book, "todo-guide", vars);
  return gh ? `${text}\n\n${say(book, "todo-guide-gh", { channel })}` : text;
}
