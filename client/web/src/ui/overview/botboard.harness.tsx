import { useMemo } from "react";
import { BotBoard } from "./BotBoard";

// ?mock=botboard#tok=<base64url 的 OverviewTokenReply>: 不登录看 Bot 工作面板, 用给的只读总览令牌真连 hxoad (#1115 截图实测), 生产包里剔除
export default function BotBoardHarness() {
  useMemo(() => {
    const m = /tok=([^&]+)/.exec(location.hash);
    if (m?.[1]) localStorage.setItem("hx.overview.token", atob(m[1].replace(/-/g, "+").replace(/_/g, "/")));
  }, []);
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className="mx-auto max-w-2xl">
        <BotBoard />
      </div>
    </div>
  );
}
