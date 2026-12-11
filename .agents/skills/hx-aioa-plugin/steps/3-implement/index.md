# 3 实现

只做一件事: 按第 1 步定的层把功能实现出来, 让清单里声明的每一项都有对应的东西。一层一份做法, 用到几层读几份。

| 层 | 做法 |
|---|---|
| L0 声明 | `impl/declare.md` |
| L1 客户端扩展点 | `impl/client.md` |
| L2a 服务端代码 | `impl/server.md` |
| L3 群 Agent | `impl/agent.md` |
| 任何界面 (views, mounts 插槽) | `impl/ui.md` (组件目录, 写法, 插槽, 图标; 由 `pnpm run gen:ui-docs` 生成) |

## 产物

插件目录 (`README.md`, `prompt.md`, 可选 `skill/`), L2a 时服务端插件目录与登记, 客户端改动 (只在接新能力时), 对应的测试。

## 过关条件

- 清单声明与实现一一对应: 声明了没实现的删掉, 实现了没声明的补上。
- 插件的界面只进插件空间与它声明的贡献点 (插槽 `mounts`)。
- 界面只用 `ui` / `recipes` 拼, 不手搓控件; 每个界面的单测都调用 `expectView`, 没有告警。
- 文本产物过文本门禁, 代码守 `AGENTS.md` 第 4 节。
