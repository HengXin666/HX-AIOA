import { useState } from "react";
import { KitAvatar, KitBlock, KitCopy, KitGlow } from ".";

// ?mock=glow: 流光着色 (#577) 三种触发; &theme=light 看浅色。截图用 always 那一块, 复制框点 "复制" 看 once
const LINE = "帮我按照 https://oa.example.com/agent/setup?k=demo 严格操作";
const BRANDS = ["claude", "codex", "gemini"];

function Stack() {
  return (
    <span className="inline-flex items-center gap-3 rounded-full bg-sem-muted py-1.5 pr-5 pl-1.5">
      <span className="flex -space-x-2">
        {BRANDS.map((b) => (
          <KitAvatar key={b} face={{ kind: "agent", brand: b }} name={b} size="lg" />
        ))}
      </span>
      <span className="text-lg font-medium text-sem-text">复制</span>
    </span>
  );
}

export default function GlowHarness() {
  const [n, setN] = useState(0);
  return (
    <div className="mx-auto grid max-w-3xl gap-4 p-6" data-glow-harness="">
      <KitBlock title="常驻 always">
        <div className="flex flex-col items-start gap-4" data-glow-shot="">
          <KitGlow trigger="always" className="rounded-full">
            <Stack />
          </KitGlow>
          <KitGlow trigger="always" className="rounded-md">
            <p className="text-2xl font-semibold text-sem-text">让我的本地 Agent 进群, 被 @ 时干活</p>
          </KitGlow>
        </div>
      </KitBlock>
      <KitBlock title="悬停 hover">
        <KitGlow className="inline-block rounded-full">
          <Stack />
        </KitGlow>
      </KitBlock>
      <KitBlock title="一次性 once: 复制框复制成功时扫一次">
        <KitCopy field value={LINE} multiline label="复制" onCopied={() => setN((x) => x + 1)} />
        <p className="mt-2 text-xs text-sem-text-muted">复制了 {n} 次</p>
      </KitBlock>
    </div>
  );
}
