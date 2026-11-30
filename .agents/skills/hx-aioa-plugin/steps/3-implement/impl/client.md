# L1 客户端扩展点

客户端不执行插件代码。插件只写声明, 两端按 `GET /api/v1/plugin-contrib/{point}` 渲染。只有接上一种新能力时才动客户端代码。

## 只写声明 (常见)

1. 查 `references/clients.md` 与 `protocol/src/v1/client-caps.ts`: 目标端在目标构建号上支持这个扩展点或组件类型吗? 不支持就收窄 `clients`。
2. 按 `references/ext-points.md` 写贡献。
   - 命令: `title`, `icon`, `run` 三选一。`run.api` 只能指向这个插件自己的 POST 接口 (服务端插件的路由或它自己的 pdata), 由服务端代理执行, 当前用户还要有该路由的权限。
   - 组件: 带 `panel` 的面板会在有账号启用后落成空间 `widgets:<插件 id>`, 只列给启用了的账号 (#200), 面板内组件类型同样要过能力表。
   - 聊天呈现: `density` `bubble` `time` `avatar`, 加 `core.replace`。
3. 本地用开发模式试 (见 `steps/4-verify/index.md`), 两端各看一遍。

## 接上一种新能力 (改客户端)

1. Web 宿主在 `client/web/src/core/plugin-ext.ts` 与 `client/web/src/ui/PluginExtHost.tsx`; 安卓在 `client/android/.../ui/settings/Plugin*.kt`。两端都读 `/plugin-contrib`, 收到 `plugin_update` 重拉, 拉失败当没有, 不挡页面。
2. 界面只用组件库 (Web 用 HX-UI 2, 安卓用 `client/android/ui`); 两端逐项对齐 (入口, 字段, 交互, 空状态)。
3. 发布后在能力表登记 "从哪个构建号起" (规则见 `references/clients.md`), 附截图。
4. 新的通用渲染不能把插件内容放进总览, 底栏, 侧栏。
