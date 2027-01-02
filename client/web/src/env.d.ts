/// <reference types="vite/client" />

declare const __WEB_BUILD__: { web: number; sha: string };
// 这次构建带了前端包的插件 (#2624, vite.config.ts 的 plugin-web 步骤从清单算出)
declare const __PLUGIN_WEB__: Record<string, { version: string; perms: string[]; allow: string[] }>;

interface ImportMetaEnv {
  readonly VITE_AIOA_DEV_SERVER?: string;
}
