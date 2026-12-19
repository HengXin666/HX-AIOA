import { Button } from "@hx/ui/ui/button";
import { Megaphone } from "lucide-react";
import { useEffect, useState } from "react";
import { freshPrs, type ReleaseNote } from "../../core/release-notes-model";
import { seeNotes, useReleaseNotes } from "../../core/release-notes";
import { KitLoading, KitPage, KitQuiet } from "../kit";
import { buildText, UPDATES_TITLE, VersionBlock, versionAnchor, versionLabel } from "./parts";

const EMPTY = "还没有更新记录";
const SUB = "每个版本改了什么, 按功能区分组; 有新的版本时打开会弹一次";
const INDEX = "全部版本";

const monthOf = (n: ReleaseNote): string => `${Number(n.day.slice(0, 4))} 年 ${Number(n.day.slice(5, 7))} 月`;

/** 左侧目录 (对照 multica.ai/changelog 的 All releases): 按月分组, 每版一行 "日 v版本", 点了滚到那一版。 */
function VersionIndex({ notes, fresh }: { notes: ReleaseNote[]; fresh: (n: ReleaseNote) => boolean }) {
  const months = [...new Set(notes.map(monthOf))];
  const go = (n: ReleaseNote) => document.getElementById(versionAnchor(n))?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <nav aria-label={INDEX} className="sticky top-0 flex flex-col gap-3 self-start pt-1">
      <h3 className="px-2 text-xs text-sem-text-muted">{INDEX}</h3>
      {months.map((m) => (
        <section key={m} className="flex flex-col gap-0.5">
          <h4 className="px-2 text-xs font-medium text-sem-text">{m}</h4>
          {notes
            .filter((n) => monthOf(n) === m)
            .map((n) => (
              <Button key={n.day} variant="ghost" size="xs" className="justify-start gap-2 text-sem-text-muted" onClick={() => go(n)}>
                <span className="w-5 text-right tabular-nums">{Number(n.day.slice(8))}</span>
                <span className="tabular-nums">{versionLabel(n)}</span>
                {fresh(n) && <span aria-label="新" className="size-1.5 rounded-full bg-brand" />}
              </Button>
            ))}
        </section>
      ))}
    </nav>
  );
}

/**
 * 更新页 #/updates (#787, 对照 Multica 的 What's new 面板与 changelog 页): 左侧按月的版本目录, 右侧每版一块 (版本号 + 日期作标题, 块内按功能区分组, 块间留白);
 * 没看过的版本标 新, 打开这页就算看过 (侧栏 更新动态 的版本号随之消失)。数据是部署生成的 /release-notes.json (core/release-notes.ts)。
 */
export default function Updates() {
  const { data, seen } = useReleaseNotes();
  const [fresh, setFresh] = useState<Set<number> | null>(null);
  useEffect(() => {
    if (!data) return;
    // 先记下没看过的 (标 新), 再记已看到, 同 Multica 打开面板时的顺序
    setFresh((f) => f ?? freshPrs(data, seen));
    void seeNotes();
  }, [data, seen]);
  const isFresh = (n: ReleaseNote) => !!fresh && n.items.some((x) => fresh.has(x.pr));
  const notes = data?.notes ?? [];
  return (
    <KitPage title={UPDATES_TITLE} sub={`${buildText()} · ${SUB}`} icon={<Megaphone />}>
      {!data ? (
        <KitLoading />
      ) : !notes.length ? (
        <KitQuiet>{EMPTY}</KitQuiet>
      ) : (
        <div className="grid grid-cols-[10rem_minmax(0,1fr)] gap-8" data-slot="updates">
          <VersionIndex notes={notes} fresh={isFresh} />
          <div className="flex min-w-0 max-w-3xl flex-col gap-10">
            {notes.map((n, i) => (
              <VersionBlock key={n.day} note={n} current={i === 0} fresh={isFresh(n)} />
            ))}
          </div>
        </div>
      )}
    </KitPage>
  );
}
