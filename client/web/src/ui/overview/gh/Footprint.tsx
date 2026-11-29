import { GFootprint } from "../glyphs";
import type { GithubTrendResult } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { FolderGit2, GitFork, Star } from "lucide-react";
import { useState } from "react";
import { EXTERNAL, LOCALE } from "../../../core/constants";
import { Panel, TONE } from "../parts";

const SHOWN = 8;

// 足迹 (对照安卓 FootprintCard): 我新建的仓库 (区分 fork, 写上游) 与我 star 的仓库, 带时间, 点开 GitHub
export function Footprint({
  data,
  className,
}: {
  data: GithubTrendResult | null;
  className?: string;
}) {
  const [stars, setStars] = useState(false);
  const [all, setAll] = useState(false);
  if (!data || (!data.created.length && !data.starred.length)) return null;
  const showStars = stars || !data.created.length;
  const list = showStars ? data.starred : data.created;
  return (
    <Panel
      title="足迹"
      icon={<GFootprint />}
      tone="amber"
      className={className}
      action={
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={showStars ? "star" : "new"}
          onValueChange={(v) => v && (setStars(v === "star"), setAll(false))}
        >
          <ToggleGroupItem value="new">
            新建仓库 {data.created.length}
          </ToggleGroupItem>
          <ToggleGroupItem value="star">
            Star {data.starred.length}
          </ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {!list.length && (
        <p className="text-xs text-muted-foreground">
          {showStars ? "还没有 star 过仓库。" : "还没有新建仓库。"}
        </p>
      )}
      <div className="-mx-2 flex flex-col">
        {(all ? list : list.slice(0, SHOWN)).map((f) => {
          const Icon = showStars ? Star : f.fork ? GitFork : FolderGit2;
          const meta = [
            showStars ? "" : f.fork ? `fork 自 ${f.parent ?? "上游"}` : "自建",
            f.private ? "私有" : "",
            f.stars !== undefined ? `★ ${f.stars}` : "",
            new Date(f.at).toLocaleDateString(LOCALE),
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <a
              key={f.repo + f.at}
              href={f.url}
              {...EXTERNAL}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/60"
            >
              <Icon
                className="size-4 shrink-0"
                style={{ color: showStars ? TONE.amber : TONE.primary }}
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{f.repo}</span>
                {f.description && (
                  <span className="block truncate text-xs text-muted-foreground">
                    {f.description}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {meta}
              </span>
            </a>
          );
        })}
      </div>
      {!all && list.length > SHOWN && (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() => setAll(true)}
        >
          再显示 {list.length - SHOWN} 个
        </Button>
      )}
    </Panel>
  );
}
