import type { DkContainer } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Boxes, Container } from "lucide-react";
import { KitRow, KitRowGroup } from "../kit";
import { groupByProject, NO_PROJECT_TEXT, stateText, stateTone } from "../../term/docker";

// 收起时右侧最多列几个对外端口 (与安卓 PORTS_SHOWN 同值)
const PORTS_SHOWN = 2;
const pubPorts = (c: DkContainer) => [...new Set(c.ports.flatMap((p) => (p.pub ? [p.pub] : [])))].slice(0, PORTS_SHOWN);

// Docker 页左栏 (#206): 按 compose 项目分组 (组头: 项目名, 运行数 / 总数, 工作目录), 独立容器一组在最后; 点一行进详情 (href 换路由, 窄屏即推入)
// 安卓同名 (ui/docker/DockerList.kt)
export function DockerList({ list, selected, hrefOf }: { list: DkContainer[]; selected?: string; hrefOf: (c: DkContainer) => string }) {
  return (
    <div className="flex flex-col gap-4">
      {groupByProject(list).map((g) => (
        <section key={g.project || "-"} aria-label={g.project || NO_PROJECT_TEXT} className="flex min-w-0 flex-col gap-1">
          <header className="flex min-w-0 flex-col gap-0.5 px-2">
            <span className="flex items-center gap-2 text-sm font-medium">
              {g.project ? <Boxes className="size-4 text-muted-foreground" /> : <Container className="size-4 text-muted-foreground" />}
              <span className="min-w-0 truncate">{g.project || NO_PROJECT_TEXT}</span>
              <Badge variant="outline" dot={g.running ? "success" : "muted"} className="ml-auto tabular-nums">
                {g.running} / {g.list.length} 运行中
              </Badge>
            </span>
            {g.workdir && (
              <span className="truncate font-mono text-xs text-muted-foreground" title={g.workdir}>
                {g.workdir}
              </span>
            )}
          </header>
          <KitRowGroup inset={false} empty={false}>
            {g.list.map((c) => (
              <KitRow
                key={c.id}
                size="sm"
                title={c.service ?? c.name}
                href={hrefOf(c)}
                arrow={false}
                active={c.id === selected}
                sub={<span className="font-mono">{c.image}</span>}
                lines={1}
                value={pubPorts(c).length ? <span className="font-mono text-xs">{pubPorts(c).map((p) => `:${p}`).join(" ")}</span> : undefined}
                badges={[{ text: stateText(c.state), tone: stateTone(c.state) }]}
              />
            ))}
          </KitRowGroup>
        </section>
      ))}
    </div>
  );
}
