# Web 端 (client/web) Agent 规范

先读根目录 `AGENTS.md`; 本文件只写 Web 端特有的约定, 与代码对不上时以代码为准并当场改本文件。

## 范围

- 只做电脑宽度。手机宽度由 `src/ui/AppGate.tsx` 拦成安卓下载页, 不写手机布局, 不截手机图。
- 界面只用 HX-UI 2 (`@hx/ui`), 缺组件去 HX-UI 提 PR, 不手写替代品。
- 所有界面文字是中文。Agent 或第三方原样公布的英文名 (权限模式, 配置项名) 先查常量里的中文表 (如 `src/agentgui/constants.ts` 的 `MODE_ZH`), 查不到才显示原名。

## Agent GUI (`src/agentgui` 数据层, `src/ui/agent/gui` 界面)

- 对标 t3code (`docs/design/agent-gui-t3code*.md`), 逐项对等表在 `docs/design/agent-gui-t3code-features.md`, 改了功能同一个提交更新对应行。
- 连接分四种, 状态都要让用户一眼看到 (顶栏 `ConnStatus`): 本机直连 (local), 局域网直连 (lan), 内网穿透直连 (tunnel), 都不通时经 Hub 中继 (只能审批)。
- 模型与权限选项来自 Agent 公布的配置 (`agentgui/opts.ts` 按实例缓存与读取状态)。读取中或读不到时如实显示原因, 不拿 "默认模型" 冒充。
- 探针脚本在 `tools/probe-agent*.mjs`, 改了要提醒用户重装探针 (`install.sh --agent`) 才生效。

## 验证

```bash
npm run typecheck
cd client/web && for f in src/agentgui/*.check.ts; do node --import tsx "$f"; done
npm run build -w client/web
```

界面改动截电脑宽度暗色 (ink) 图自检, 记进本次 Aegis 工作区的 `90-evidence.md`。
