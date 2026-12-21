import { releaseByArea, RELEASE_AREA_OTHER, type ReleaseKind } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Bot, Cloud, FolderKanban, HardDrive, LayoutDashboard, Mail, MessageSquare, Palette, Puzzle, Rss, Smartphone, Sparkles, SquareTerminal, UserRound, type LucideIcon } from "lucide-react";
import { EXTERNAL, LOCALE } from "../../core/constants";
import { RELEASE_KIND_LABEL, releasePrUrl, type ReleaseItem, type ReleaseNote } from "../../core/release-notes-model";
import { KIT_TEXT, KitBlock, type KitTone } from "../kit";

// 更新页与弹窗共用的一版 (#787): 版本号 + 日期作块标题, 块内按功能区分组 (协议 releaseByArea), 每条一句 "哪个功能 改了什么" 加 PR 号
export const UPDATES_TITLE = "更新动态";
export const UPDATES_NEW = "新";
export const UPDATES_CURRENT = "当前版本";
const KIND_TONE: Record<ReleaseKind, KitTone> = { feat: "success", fix: "warning", perf: "primary", other: "muted" };
const AREA_ICON: Record<string, LucideIcon> = {
  群聊: MessageSquare,
  "云 Agent": Cloud,
  "本地 Agent": Bot,
  信息流: Rss,
  总览: LayoutDashboard,
  项目与待办: FolderKanban,
  插件: Puzzle,
  主机与终端: SquareTerminal,
  文件与网盘: HardDrive,
  邮件: Mail,
  外观: Palette,
  账号与设置: UserRound,
  安卓: Smartphone,
};
// 版本按合入日 (UTC+8) 分 (tools/release_notes.py), 日期也按它写
const NOTES_TZ = "Asia/Shanghai";

export const versionLabel = (n: ReleaseNote): string => `v${n.version}`;
export const releaseDate = (n: ReleaseNote): string => new Date(n.at).toLocaleDateString(LOCALE, { timeZone: NOTES_TZ, year: "numeric", month: "long", day: "numeric", weekday: "short" });
/** 当前构建, 同 我 → 关于 的 Web 版本。 */
export const buildText = (): string => `Web ${__WEB_BUILD__.web} (${__WEB_BUILD__.sha})`;
export const versionAnchor = (n: ReleaseNote): string => `v-${n.day}`;

function AreaHead({ area, n }: { area: string; n: number }) {
  const Icon = AREA_ICON[area] ?? Sparkles;
  return (
    <h4 className="flex items-center gap-2 text-sm font-medium text-sem-text">
      <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-md bg-sem-muted text-sem-text-muted [&>svg]:size-4">
        <Icon />
      </span>
      {area}
      <span className="text-xs font-normal text-sem-text-muted tabular-nums">{n}</span>
    </h4>
  );
}

function Item({ x }: { x: ReleaseItem }) {
  return (
    <li className="min-w-0" data-release={x.pr}>
      <p className="text-sm leading-6 text-sem-text">
        <span className={`mr-2 text-xs font-medium ${KIT_TEXT[KIND_TONE[x.kind]] || "text-sem-text-muted"}`}>{RELEASE_KIND_LABEL[x.kind]}</span>
        {x.text}
        <a
          href={releasePrUrl(x.pr)}
          {...EXTERNAL}
          aria-label={`在 GitHub 打开 PR #${x.pr}`}
          title={`在 GitHub 打开 PR #${x.pr}`}
          className="ml-2 rounded-sm text-xs text-sem-text-muted tabular-nums underline-offset-2 hover:text-sem-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          #{x.pr}
        </a>
      </p>
    </li>
  );
}

/** 一版: 块标题是版本号与日期 (当前版本 / 新 标在右上), 块内一段一个功能区, 段间留白, 其他 在最后。 */
export function VersionBlock({ note, current, fresh }: { note: ReleaseNote; current?: boolean; fresh?: boolean }) {
  const groups = releaseByArea(note.items);
  return (
    <section id={versionAnchor(note)} className="scroll-mt-4" data-version={note.version}>
      <KitBlock
        title={<span className="text-base font-semibold tabular-nums">{versionLabel(note)}</span>}
        hint={current ? `${releaseDate(note)} · ${buildText()}` : releaseDate(note)}
        count={note.items.length}
        action={
          (current || fresh) && (
            <span className="flex items-center gap-1.5">
              {fresh && <Badge>{UPDATES_NEW}</Badge>}
              {current && (
                <Badge variant="outline" dot="info">
                  {UPDATES_CURRENT}
                </Badge>
              )}
            </span>
          )
        }
      >
        <div className="flex min-w-0 flex-col gap-6">
          {groups.map((g) => (
            <section key={g.area} className="flex min-w-0 flex-col gap-3" data-area={g.area === RELEASE_AREA_OTHER ? "other" : g.area}>
              <AreaHead area={g.area} n={g.items.length} />
              <ul className="flex min-w-0 flex-col gap-3 pl-9">
                {g.items.map((x) => (
                  <Item key={`${x.pr}:${x.text}`} x={x} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      </KitBlock>
    </section>
  );
}
