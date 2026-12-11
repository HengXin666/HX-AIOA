import { SHARE_ROLE_LABEL, type ShareView } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { kitToast } from "../kit/feedback";
import { shares, useShares } from "../../core/shares";
import { errText, Group, Row } from "./parts";

// 资源怎么称呼: "点子待办 · 分区 生活"
const what = (s: ShareView) => `${s.pluginName} · ${s.label} "${s.title}"`;
const run = (p: Promise<unknown>, ok?: string) => p.then(() => ok && kitToast.success(ok), (e: unknown) => kitToast.error(errText(e)));

/**
 * 我的共享 (#204, 对照安卓 share/SharesPage.kt): 跨插件统一的三栏。待我处理的邀请 (接受 / 拒绝), 共享给我的 (退出),
 * 我共享出去的 (撤销; 改角色在共享面板里)。数据始终归所有者。
 */
export default function Shares() {
  const l = useShares();
  const inbox = l.in.filter((s) => s.state === "pending");
  const joined = l.in.filter((s) => s.state === "active");
  const accept = async (s: ShareView) => {
    try {
      const on = await shares.accept(s);
      kitToast.success(on ? `已加入 ${s.title}` : `已加入 ${s.title}; 先在 我的 > 插件 里启用 ${s.pluginName} 才看得到`);
    } catch (e) {
      kitToast.error(errText(e));
    }
  };
  return (
    <>
      <Group title={`待处理的邀请 (${inbox.length})`}>
        {!inbox.length && <p className="text-sm text-muted-foreground">没有待处理的邀请</p>}
        {inbox.map((s) => (
          <Row
            key={`${s.plugin}|${s.type}|${s.owner}|${s.rid}`}
            label={`${s.ownerName} 邀请你${s.role === "write" ? "一起编辑" : "查看"} ${what(s)}`}
            value={
              <span className="flex gap-1">
                <Button size="xs" onClick={() => void accept(s)}>
                  接受
                </Button>
                <Button size="xs" variant="ghost" onClick={() => void run(shares.decline(s), "已拒绝")}>
                  拒绝
                </Button>
              </span>
            }
          />
        ))}
      </Group>
      <Group title="共享给我的">
        {!joined.length && <p className="text-sm text-muted-foreground">还没有人共享给你</p>}
        {joined.map((s) => (
          <Row
            key={`${s.plugin}|${s.type}|${s.owner}|${s.rid}`}
            label={`${what(s)} · 来自 ${s.ownerName} · ${SHARE_ROLE_LABEL[s.role]}`}
            value={
              <Button size="xs" variant="ghost" onClick={() => void run(shares.drop(s), "已退出")}>
                退出
              </Button>
            }
          />
        ))}
      </Group>
      <Group title="我共享出去的">
        {!l.out.length && <p className="text-sm text-muted-foreground">还没有共享给别人; 在插件里点 "共享" 发起</p>}
        {l.out.map((s) => (
          <Row
            key={`${s.plugin}|${s.type}|${s.rid}|${s.member}`}
            label={`${what(s)} → ${s.memberName} · ${SHARE_ROLE_LABEL[s.role]}${s.state === "pending" ? " · 待接受" : ""}`}
            value={
              <span className="flex gap-1">
                <Button size="xs" variant="ghost" onClick={() => shares.open({ plugin: s.plugin, type: s.type, rid: s.rid })}>
                  管理
                </Button>
                <Button size="xs" variant="ghost" onClick={() => void run(shares.drop(s), "已撤销")}>
                  撤销
                </Button>
              </span>
            }
          />
        ))}
      </Group>
    </>
  );
}
