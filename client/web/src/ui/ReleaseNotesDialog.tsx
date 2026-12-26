import { Button } from "@hx/ui/ui/button";
import { ArrowRight } from "lucide-react";
import { useEffect } from "react";
import { link } from "../app/router";
import { checkNotes, seeNotes, useNotesState } from "../core/release-notes";
import { KitOverlay } from "./kit";
import { buildText, VersionBlock } from "./updates/parts";

const TITLE = "更新了什么";
const ALL = "查看全部更新";
const OK = "知道了";
// 太久没开时只弹最新的几版, 其余在更新页
const POP_VERSIONS = 3;

/**
 * 有没看过的更新时打开就弹 (#787, 切点 web.update.notes 的弹窗, 对照 Multica 的 What's new): 没看过的每个版本一块
 * (版本号 + 日期, 块内按功能区), 底部 查看全部更新 (进 #/updates) 与 知道了; 任何一种关法都算看过, 侧栏 更新动态 随时再看。vite dev 里不自己查 (截图入口手动查)。
 * 打开时焦点给弹层本身 (#1709): 否则落到第一个亮点的 图 按钮上, 它的悬停预览遇焦点就开, 一开窗就挡住正文
 */
export function ReleaseNotesDialog({ check = !import.meta.env.DEV }: { check?: boolean }) {
  const { unread, popup } = useNotesState();
  useEffect(() => {
    if (check) void checkNotes();
  }, [check]);
  if (!popup || !unread.length) return null;
  const see = () => void seeNotes();
  const footer = (
    <>
      <Button variant="ghost" asChild>
        <a href={link("updates")} onClick={see}>
          {ALL}
          <ArrowRight />
        </a>
      </Button>
      <Button onClick={see}>{OK}</Button>
    </>
  );
  return (
    <KitOverlay open onClose={see} size="lg" title={TITLE} description={`已更新到 ${buildText()}`} footer={footer} focusBody bodyClass="max-h-[65vh] overflow-y-auto" testId="release-notes">
      <div className="flex min-w-0 flex-col gap-8">
        {unread.slice(0, POP_VERSIONS).map((n, i) => (
          <VersionBlock key={n.day} note={n} current={i === 0} fresh />
        ))}
      </div>
    </KitOverlay>
  );
}
