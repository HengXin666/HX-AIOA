import type { Envelope } from "@hx-aioa/protocol";
import { TooltipProvider } from "@hx/ui/ui/tooltip";
import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../../core/projects-mock";
import { mockApi, mockSignIn } from "../../dev/harness";
import { MailDetail } from "./MailDetail";
import { PickMailbox } from "./MailToBox";

// ?mock=mail-out (#2284): 邮件详情页头的 "转发到邮箱", &box 打开选地址的弹层 (两个已验证, 一个没验证不列)
const q = new URLSearchParams(location.search);
const MAIL = {
  id: "ml_demo",
  seq: 0,
  ts: Date.now() - 20 * 60_000,
  kind: "event",
  source: { id: "mail:GitHub", name: "GitHub", type: "email", icon: "mail" },
  priority: "worth_reading",
  channel: "mail",
  data: {
    title: "[HengXin666/HX-AIOA] PR run failed: 切面棘轮 - fix(ctx): 回执续推",
    severity: "info",
    summary: "切面棘轮 failed\n默认实现的直调比 base 多 1 处, 见日志。",
    mail: { from: "notifications@github.com", name: "GitHub", to: "loli@woa.qzz.io", vendor: "GitHub", category: "开发", via: "cf", kind: "github" },
  },
} as unknown as Envelope;

mockApi(MOCK_USERS[0]!, (path) => {
  if (path.endsWith("/mail/dests")) return { dests: [{ email: "hxloli@qq.com", verified: true }, { email: "me@gmail.com", verified: true }, { email: "new@example.com", verified: false }] };
  return undefined;
});

export default function MailOutHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(() => setReady(true)), []);
  if (!ready) return null;
  return (
    <TooltipProvider>
      <div className="flex h-dvh w-full max-w-3xl">
        <div className="flex min-w-0 flex-1 flex-col">
          <MailDetail m={MAIL as never} />
        </div>
      </div>
      {q.has("box") && <PickMailboxShot />}
    </TooltipProvider>
  );
}

function PickMailboxShot() {
  return <PickMailbox onPick={() => undefined} onClose={() => undefined} />;
}
