import { PATH_SETTINGS, SETTING_DISPATCH_PAUSED } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockSignIn } from "../dev/harness";
import { DispatchPauseBlock, DispatchPausedNotice } from "./DispatchPause";

// ?mock=dispatchpause: 主人看全局急停 (#2491 截图自检): 总览顶部的 派活已暂停 提示条与外接令牌页的开关, 假设置开着暂停; 点恢复或开关就地切换, 生产包里剔除
let settings: Record<string, unknown> = { [SETTING_DISPATCH_PAUSED]: true };
mockApi(MOCK_USERS[0]!, (path, init) => {
  if (!path.endsWith(PATH_SETTINGS)) return undefined;
  if (init?.method === "PATCH") {
    const patch = JSON.parse(String(init.body)) as Record<string, unknown>;
    settings = Object.fromEntries(Object.entries({ ...settings, ...patch }).filter(([, v]) => v !== null));
  }
  return { settings };
});

export default function DispatchPauseHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  return (
    <div className="min-h-screen bg-sem-background p-6">
      {ready && (
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          <DispatchPausedNotice />
          <DispatchPauseBlock />
        </div>
      )}
    </div>
  );
}
