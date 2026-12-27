import { globalProgress } from "@hx-aioa/protocol";
import { useMemo } from "react";
import { ProgressBoard } from "./Progress";
import { sampleBoard, sampleTopics } from "./progress-sample";

// ?mock=progress: 不登录看全局进展 (#2216), 用议题 #31327 图例 v1 的 25 件真实在途样例, 生产包里剔除
export default function ProgressHarness() {
  const p = useMemo(() => {
    const now = Date.now();
    return globalProgress({ topics: sampleTopics(now), board: sampleBoard(now) });
  }, []);
  return (
    <div className="min-h-screen bg-sem-background p-6">
      <div className="mx-auto max-w-5xl">
        <ProgressBoard p={p} />
      </div>
    </div>
  );
}
