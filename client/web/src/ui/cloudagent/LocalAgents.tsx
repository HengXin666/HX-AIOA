import { LOCAL_LOST_LABEL, LOCAL_PICK_CAN, LOCAL_PICK_NO, LOCAL_POOL_TITLE, PATH_LOCAL_AGENTS, type CtxLocalAgent, type LocalAgents } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { RefreshCw, TerminalSquare } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { KitRow, KitRowGroup, KitSection, type KitTone } from "../kit";

// 人员池的本地 Agent 一组 (#2496, 同安卓 LocalAgentsView.kt): 打开与回到前台各读一次 GET /local-agents, 不设定时器; 没有本地令牌或取不到就不画
// 次行照画服务端按协议 localLine 拼好的 line (工作中 phase / 阻塞原因 / 恢复时刻), 两端不另拼; 切点 ui.cloudagent.locals, 插件按 data-point 包住或换掉
export const POINT_LOCALS = "ui.cloudagent.locals";

export function useLocalAgents() {
  const [data, setData] = useState<LocalAgents | null>(null);
  const load = () => void api<LocalAgents>(PATH_LOCAL_AGENTS).then(setData, () => undefined);
  useEffect(() => {
    load();
    const back = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  return { data, load };
}

/** 可派标签: 可派绿点; 不派时失联 (心跳超时) 给危险色, 阻塞的给警示色, 离线与能力不够给灰。 */
const pickTone = (r: CtxLocalAgent): KitTone => (r.can ? "success" : r.lost ? "danger" : r.blocked ? "warning" : "muted");

export function LocalAgentRow({ r }: { r: CtxLocalAgent }) {
  const pick = { text: r.can ? LOCAL_PICK_CAN : r.lost ? LOCAL_LOST_LABEL : LOCAL_PICK_NO, tone: pickTone(r) };
  return <KitRow size="sm" media={<TerminalSquare />} icon title={r.name} sub={r.line} badges={[...(r.product ? [{ text: r.product }] : []), pick]} dim={!r.online || !!r.lost} attrs={{ "data-local": r.id, ...(r.lost ? { "data-lost": "" } : {}) }} />;
}

/** 云 Agent 页侧栏 "最近的回复" 上方的一组。 */
export function LocalAgentsSection({ data, load }: ReturnType<typeof useLocalAgents>) {
  if (!data?.locals.length) return null;
  return (
    <div className="contents" data-point={POINT_LOCALS}>
      <KitSection
        title={LOCAL_POOL_TITLE}
        count={data.locals.length}
        action={
          <Button size="icon-xs" variant="ghost" aria-label="刷新本地 Agent" onClick={load}>
            <RefreshCw />
          </Button>
        }
      >
        <KitRowGroup empty={false}>
          {data.locals.map((r) => (
            <LocalAgentRow key={r.id} r={r} />
          ))}
        </KitRowGroup>
      </KitSection>
    </div>
  );
}
