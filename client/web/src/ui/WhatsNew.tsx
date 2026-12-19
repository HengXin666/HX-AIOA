import { Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@hx/ui/ui/button";
import { KitOverlay } from "./kit/overlay";

// 更新说明 (#787): 部署时由 tools/release_notes.py 生成 /release-notes.json (合入 PR 写给用户的 "## 更新说明")
// 打开时比对本机看过的最新一条, 有新的就弹; 关于页看历史
export type NoteItem = { id: number; date: string; lines: string[] };

const NOTES_URL = "/release-notes.json";
const SEEN_KEY = "hx-notes-seen";
const POP_MAX = 6;

export async function loadNotes(): Promise<NoteItem[]> {
  try {
    const r = await fetch(NOTES_URL, { cache: "no-cache" });
    if (!r.ok) return [];
    const j = (await r.json()) as { items?: NoteItem[] };
    return Array.isArray(j.items) ? j.items.filter((x) => x.lines?.length) : [];
  } catch {
    return [];
  }
}

function byDate(items: NoteItem[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const it of items) out.set(it.date, [...(out.get(it.date) ?? []), ...it.lines]);
  return [...out.entries()];
}

/** 按日期分组的条目; 弹窗与关于页共用。 */
export function NotesList({ items }: { items: NoteItem[] }) {
  return (
    <div className="flex flex-col gap-4" data-testid="notes-list">
      {byDate(items).map(([date, lines]) => (
        <section key={date} className="flex flex-col gap-2">
          <div className="text-xs text-muted-foreground">{date}</div>
          <ul className="flex flex-col gap-2">
            {lines.map((l, i) => (
              <li key={i} className="flex items-start gap-3 rounded-lg bg-muted/50 px-3 py-2.5 text-sm leading-relaxed">
                <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span>{l}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** 有没看过的更新就弹 "这次更新了什么"; 第一次装没有记录时也弹最新几条。 */
export function WhatsNew() {
  const [all, setAll] = useState<NoteItem[]>([]);
  const [fresh, setFresh] = useState<NoteItem[]>([]);
  useEffect(() => {
    void loadNotes().then((items) => {
      const seen = Number(localStorage.getItem(SEEN_KEY) ?? 0);
      setAll(items);
      setFresh(items.filter((x) => x.id > seen).slice(0, POP_MAX));
    });
  }, []);
  const close = () => {
    const top = Math.max(0, ...all.map((x) => x.id));
    localStorage.setItem(SEEN_KEY, String(top));
    setFresh([]);
  };
  return (
    <KitOverlay
      open={fresh.length > 0}
      onClose={close}
      title="这次更新了什么"
      description="设置 → 关于 里随时能再看"
      testId="whats-new"
      footer={<Button onClick={close}>知道了</Button>}
    >
      <NotesList items={fresh} />
    </KitOverlay>
  );
}
