import { MotionProvider } from "@hx/ui/motion";
import { ThemeProvider } from "@hx/ui/theme";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { watchVersion } from "./core/version";
import "./index.css";
// 外观 → 文字的字体栈 (方案 v5 W2), index.css 已到 500 行上限, 单独一份
import "./look-fonts.css";
import { ThemeHost } from "./ui/ThemeHost";

watchVersion();
// Service Worker 与 Web Push 由 core/push.ts 提供 (W3); 该文件不存在时这里什么都不做
const push = import.meta.glob<{ registerSW?: () => unknown; syncPush?: () => Promise<void> }>("./core/push.ts");
// 注册 SW; 浏览器自己换过订阅时重报一次 (未登录或没开通知时 syncPush 什么也不做)
void push["./core/push.ts"]?.().then(async (m) => {
  await m.registerSW?.();
  await m.syncPush?.().catch(() => undefined);
});
// dev 下 ?agmock: 不登录直接看 Agent GUI 工作台 (内存模拟主机), 生产包里这段被剔除
const DevHarness = import.meta.env.DEV && location.search.includes("agmock") ? lazy(() => import("./agentgui/dev-harness")) : null;
// dev 下 ?camock: 不登录看云 Agent 整页 (假数据, 截图自检), 生产包里同样剔除
const CaHarness = import.meta.env.DEV && location.search.includes("camock") ? lazy(() => import("./ui/cloudagent/dev-harness")) : null;
// dev 下 ?pvmock: 不登录看插件界面 (慢慢买形状的假数据), 截图自检, 生产包里同样剔除
const PvHarness = import.meta.env.DEV && location.search.includes("pvmock") ? lazy(() => import("./ui/pview/dev-harness")) : null;
// dev 下 ?dkmock: 不登录看 Docker 页 (假容器与 compose 文件, #206), 截图自检, 生产包里同样剔除; 地址带 #/res/docker/nas/<容器> 直接看详情
const DkHarness = import.meta.env.DEV && location.search.includes("dkmock") ? lazy(() => import("./ui/docker/dev-harness")) : null;
// dev 下 ?chatmock: 不登录看群聊页 (假数据), 与 ?camock 的云 Agent 对话对照截图, 生产包里同样剔除
const ChatHarness = import.meta.env.DEV && location.search.includes("chatmock") ? lazy(() => import("./ui/chat-view/dev-harness")) : null;
// dev 下 ?cfmock: 不登录看 CF 额度按时段 (假数据, #215), 截图自检, 生产包里同样剔除
const CfHarness = import.meta.env.DEV && location.search.includes("cfmock") ? lazy(() => import("./ui/resources/cf-harness")) : null;
// dev 下 ?prmock: 不登录看提示词页 (仓库里的默认正文加两条假覆盖, #313), 截图自检, 生产包里同样剔除; 地址带 #/me/prompts/<id> 直接看某条
const PrHarness = import.meta.env.DEV && location.search.includes("prmock") ? lazy(() => import("./ui/me/prompts-harness")) : null;
// dev 下 ?kitshots=<件名>: 组件库里一个件的样例单独画出来, 给 tools/kit-shots.ts 截文档图 (#219), 生产包里同样剔除
const KitShots = import.meta.env.DEV && location.search.includes("kitshots") ? lazy(() => import("./ui/pview/kit-shots")) : null;
// dev 下 ?mock=<名>: 按文件自动发现 ui/**/<名>.harness.tsx (ui/dev/harness.tsx), 新截图入口只加 harness 文件, 生产包里同样剔除
const MockHarness = import.meta.env.DEV && new URLSearchParams(location.search).has("mock") ? lazy(() => import("./ui/dev/harness")) : null;
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ThemeProvider defaultMode="dark" defaultSkin="seed">
        {/* HX-UI 的动效组件 (图表, 骨架, 弹层) 一律用 m.*, 要根部的 MotionProvider 加载特性, 否则停在初始态 */}
        <MotionProvider>
          <ThemeHost />
          {MockHarness ? (
            <Suspense fallback={null}>
              <MockHarness />
            </Suspense>
          ) : KitShots ? (
            <Suspense fallback={null}>
              <KitShots />
            </Suspense>
          ) : PrHarness ? (
            <Suspense fallback={null}>
              <PrHarness />
            </Suspense>
          ) : CfHarness ? (
            <Suspense fallback={null}>
              <CfHarness />
            </Suspense>
          ) : ChatHarness ? (
            <Suspense fallback={null}>
              <ChatHarness />
            </Suspense>
          ) : PvHarness ? (
            <Suspense fallback={null}>
              <PvHarness />
            </Suspense>
          ) : DkHarness ? (
            <Suspense fallback={null}>
              <DkHarness />
            </Suspense>
          ) : CaHarness ? (
            <Suspense fallback={null}>
              <CaHarness />
            </Suspense>
          ) : DevHarness ? (
            <Suspense fallback={null}>
              <DevHarness />
            </Suspense>
          ) : (
            <App />
          )}
        </MotionProvider>
      </ThemeProvider>
    </StrictMode>,
  );
}
