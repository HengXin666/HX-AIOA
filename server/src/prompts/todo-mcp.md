## instructions 说明 (initialize)
用户的待办清单。先 list_todos 再回答待办相关的问题。

## list list_todos
列出待办 (Markdown, 按日期和仓库分组, 子待办缩进)。默认只列未完成的。

## add add_todo
新增一条待办, 返回它的 id。

## update update_todo
按 id 修改待办 (状态, 标题, 关联 issue 等), 只传要改的字段。
