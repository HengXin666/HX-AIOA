// 切点契约登记表的一段 (#2452, 方案 v5 第 2.6 节): 主题怎么合成, 合成结果怎么落到端上; 运行在客户端, 由 aop.ts 合并成 AOP_POINTS
// 主题两个点在声明式皮 (设计第 5 节 P4) 落地前只有 core: 一层, 主题之间的叠加用 extends 表达; ui.plugin.* 两个点 (#2624) 在 Web 经客户端切面运行 (client/web/src/core/ui-aop.ts) 叠加
import { ctx, list, scalar, trail, REACH_DEPLOY, type AopPointDef } from "./aop-def";

export const AOP_POINTS_UI = {
  // 合成顺序: HX-UI seed 皮肤 -> core: 默认 seed -> 选中主题 (extends 父主题在内层) -> 用户层 -> 无障碍保护 (永远最外); catalog 来自 /plugin-contrib/themes
  "ui.theme.resolve": {
    run: "client",
    sync: true,
    subject: "viewer",
    subjectAt: "uid",
    reach: REACH_DEPLOY,
    input: { uid: ctx("string?"), mode: ctx("ThemeMode"), catalog: ctx("Record<string, HxTheme>"), pick: scalar("Partial<Record<ThemeMode, string>>?"), tweak: scalar("ThemeTweak?"), a11y: ctx("ThemeA11y?") },
    output: {
      mode: scalar("ThemeMode"),
      seeds: scalar("ThemeSeeds"),
      contrast: scalar("number"),
      material: scalar("ThemeMaterial"),
      tokens: scalar("Partial<Record<ThemeNumToken, number>>"),
      overrides: scalar("Partial<Record<ThemeOverride, string>>"),
      syntax: scalar("Partial<Record<ThemeSyntaxKey, string>>"),
      fonts: scalar("ThemeFonts"),
      size: scalar("ThemeSize"),
      wallpaper: scalar("ThemeWallpaper | null"),
      contrastFails: scalar("number"),
      chain: trail("string[]"),
      ignored: list("string[]"),
    },
    core: "core:theme-resolve (protocol/src/v1/theme-resolve.ts resolveTheme)",
    issue: "#2452",
  },
  // 合成结果 -> 宿主写的 seed 输入变量 (--hx-seed-*, --hx-contrast, --hx-font-size) 与根元素属性 (data-skin=seed, data-material, data-hx-mode); Web ThemeHost 写根元素, 安卓给 HxTheme
  "ui.theme.apply": {
    run: "client",
    sync: true,
    subject: "viewer",
    subjectAt: "uid",
    reach: REACH_DEPLOY,
    input: { uid: ctx("string?"), resolved: ctx("ResolvedTheme"), client: ctx("string") },
    output: { vars: scalar("Record<string, string>"), attrs: scalar("Record<string, string>") },
    core: "core:theme-apply (protocol/src/v1/theme-resolve.ts applyTheme)",
    issue: "#2452",
  },
  // 插件自带前端 (#2624): 整页插槽 (app.page / space.page) 画插件的沙箱 iframe 还是回落声明式界面; Web 经 client/web/src/core/ui-aop.ts 叠切面, 皮上能再盖皮
  "ui.plugin.frontend": {
    run: "client",
    sync: true,
    subject: "viewer",
    reach: REACH_DEPLOY,
    claim: "plugin",
    input: { plugin: ctx("string"), decl: ctx("FrontendDecl | null"), slot: ctx("string"), ctx: ctx("string?"), caps: ctx("string[]"), version: ctx("string?"), perms: ctx("string[]?") },
    output: { kind: scalar('"frame" | "views"'), src: scalar("string?"), sandbox: scalar('"allow-scripts"?'), csp: scalar("string?"), view: scalar("string?") },
    core: "core:plugin-frontend (protocol/src/v1/plugin-frontend.ts pluginFrontend)",
    issue: "#2624",
  },
  // iframe 发来的每条桥消息: call 只许本插件接口前缀 (清单 actions 的 call.path 公共前缀), act 只许本插件界面, nav 只许站内; 切面可再收紧或改写
  "ui.plugin.bridge": {
    run: "client",
    sync: true,
    subject: "viewer",
    reach: REACH_DEPLOY,
    claim: "plugin",
    input: { plugin: ctx("string"), allow: ctx("string[]"), msg: scalar("FrameMsg") },
    output: { ok: scalar("boolean"), msg: scalar("FrameMsg?"), error: scalar("string?") },
    core: "core:plugin-bridge (protocol/src/v1/plugin-frontend.ts pluginBridge)",
    issue: "#2624",
  },
} as const satisfies Record<string, AopPointDef>;
