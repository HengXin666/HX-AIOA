# #170 点子待办插件 Web 端适配

## 目标
Web 端能完整使用点子待办插件, 与安卓 (ui/todo/*) 对齐; 插件界面只走它声明的空间与群, 不进总览。

## 范围
- 工作台入口: 用 #167 的插件空间 (`#/plugins/<空间>`); 整个空间只有一个待办组件时整页显示看板 (`ui/space/TodoSpace.tsx`), 和别的组件同一空间时显示精简列表 (`ui/todo/TodoCompact.tsx`), "打开看板" 进 `#/plugins/<空间>/board`。
- 看板 (`ui/todo/TodoBoard.tsx`, `model.ts`, `tree.ts`): 看板 / 分区 / 截止 / 日期 / 仓库, 父子树, 孤儿标上级, 子孙进度, 倒计时, 筛选按群记住。
- 详情 (`TodoSheet.tsx`), 编辑 (`TodoEdit.tsx`): 提醒, 手机响铃, 周期, 截止快捷, 子项, 撤销上次完成。
- 撤销条 (`actions.tsx`), 消息下挂待办 (`TodoChips.tsx`), 群待办页 (`GroupTodo.tsx`, `#/chat/<群>/todo`)。
- 清单 `clients` 加 `web` (Web 构建发布后再写真实构建号)。

## 不做
- 总览里的重点待办 (插件不进总览); 原 `StarTodos.tsx` 删除。
- Web 上的系统闹钟 (浏览器没有), 只保留开关说明。

## 验收
- typecheck, server/cli 测试, check:plugins, web build。
- 截图: 电脑宽 1600 与中宽 1100 (手机宽 Web 是下载页), 暗色。
