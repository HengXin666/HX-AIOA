import { Alert, AlertDescription } from "@hx/ui/ui/alert";
import { Button } from "@hx/ui/ui/button";
import { ipRefusedText, CLOUD_AGENT_FORBIDDEN_ROTATED, cloudAgentAutoRotated } from "@hx-aioa/protocol";
import { RefreshCw, ShieldAlert, Shuffle } from "lucide-react";
import { Component, type ReactNode } from "react";
import { KitError } from "../kit";

export const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Hark 上游回 403: 绝大多数是这个账号的出口 IP 被拦 (节点被封或与登录时对不上), 换一个可用 IP 通常就好
// 出口 IP 被拦 (#1167: 各产品的说法在适配器 ipRefused 里), 加上本页自己的提示原话
const ROTATE_SAID = /出口 IP 被拦/;
export const isForbidden = (m: string) => ROTATE_SAID.test(m) || ipRefusedText(m);
export const FORBIDDEN_TEXT = "Hark 拒绝了请求 (403), 多半是这个账号的出口 IP 被拦了";

// 云端还是旧版, 没有这个接口
const MISSING = /云端接口返回 404|not mocked|^没有$/;
export const isMissing = (m: string) => MISSING.test(m);

/** 把云端错误换成看得懂的一句话 */
export function friendly(e: unknown): string {
  const m = msgOf(e);
  // 服务端已自动换过 IP (#861 切点 cloud-agent.forbidden.retry) 仍被拒时照实说, 手动换 IP 只是兜底
  if (isForbidden(m)) return cloudAgentAutoRotated(m) ? `${CLOUD_AGENT_FORBIDDEN_ROTATED}: ${m}` : `${FORBIDDEN_TEXT}, 到右栏点 "随机换一个可用 IP" 再试`;
  return m;
}

/** 403 的提示条: 直接给换 IP 与重试 */
export function ForbiddenNotice({ onRotate, onRetry, rotating }: { onRotate: () => void; onRetry: () => void; rotating?: boolean }) {
  return (
    <Alert className="border-warning/30 bg-warning/10">
      <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2 text-foreground">
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <ShieldAlert className="size-4 shrink-0 text-warning" />
          <span>{FORBIDDEN_TEXT}, 换一个可用 IP 后重试。</span>
        </span>
        <span className="flex shrink-0 gap-2">
          <Button size="sm" onClick={onRotate} disabled={rotating}>
            <Shuffle className={rotating ? "animate-pulse" : ""} />
            {rotating ? "换 IP 中" : "随机换一个可用 IP"}
          </Button>
          <Button size="sm" variant="outline" onClick={onRetry}>
            <RefreshCw />
            重试
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
}

type BoundaryProps = { title: string; children: ReactNode; resetKey?: unknown };
type BoundaryState = { failed: { error: unknown } | null };

/**
 * 局部错误边界 (p12): 云 Agent 页的一块 (账号列表, 对话, 账号信息, 接入管理) 渲染出错时只这一块画 KitError (哪块 + 原因 + 重试),
 * 别的块照常用; 为什么: 网关回怪形状时以前一处 throw 整页白屏。resetKey 变了 (换账号, 换接入) 自动再试。
 */
export class CaBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: null };
  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { failed: { error } };
  }
  override componentDidCatch(error: unknown) {
    console.error(`[云 Agent] ${this.props.title}`, error);
  }
  override componentDidUpdate(prev: BoundaryProps) {
    if (this.state.failed && !Object.is(prev.resetKey, this.props.resetKey)) this.setState({ failed: null });
  }
  override render() {
    const f = this.state.failed;
    if (!f) return this.props.children;
    return <KitError title={this.props.title} reason={msgOf(f.error)} onRetry={() => this.setState({ failed: null })} />;
  }
}
