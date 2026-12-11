import { MAX_PDATA_BATCH, MAX_PDATA_ROWS, PATH_PDATA_COLL, TODO_COLL, TODO_PLUGIN, todoRowId } from "@hx-aioa/protocol";

// 插件任务里待办接口说明的变量, 正文在 plugin-task 文档里; 数据在插件数据 pdata 里 (#101)
export function todoVars(channel: string): Record<string, string> {
  const path = PATH_PDATA_COLL.replace("{plugin}", TODO_PLUGIN).replace("{coll}", TODO_COLL);
  const row = `{"channel":"${channel}","title":"...","note":"...","state":"open","prio":2,"src":542,"created":1764000000000}`;
  return { plugin: TODO_PLUGIN, coll: TODO_COLL, id: todoRowId(channel, "t-542"), row, path, channel, batch: String(MAX_PDATA_BATCH), maxRows: String(MAX_PDATA_ROWS) };
}
