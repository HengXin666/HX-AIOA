import { TEMPLATE_DRAFT_KEPT, TEMPLATE_LOAD_FAIL, TEMPLATE_NONE, TEMPLATE_PICK, TEMPLATE_SAMPLE, templateTags, type AgentTemplate } from "@hx-aioa/protocol";
import { useMemo } from "react";
import type { Message } from "../../../core/chats";
import { feedEntries } from "../../../core/feed-items";
import { KitChips, KitError, KitLoading, KitSection } from "../../kit";
import { FeedCard } from "../feed/FeedCard";

// 示例条目不属于任何群, 不读反馈信号
const SAMPLE_GROUP = "";
// 骨架与模板标签同形: 一排胶囊
const LOADING_CHIPS = 4;

/** 示例产物: 模板的 sample 当成一条推送, 用信息流同一张卡 (切点 ui.feed.card) 只读画出; 排在任务框下面, 不挡要改的任务。 */
export function TemplateSample({ t }: { t: AgentTemplate }) {
  const entries = useMemo(() => feedEntries([{ id: `tpl-${t.id}`, seq: 0, ts: 0, kind: "event", source: { id: `tpl:${t.id}`, name: t.sample.source ?? t.name }, data: { title: t.name, feed: t.sample } } as unknown as Message]), [t]);
  const tags = useMemo(() => templateTags(t), [t]);
  return (
    <KitSection title={TEMPLATE_SAMPLE} summary={t.line}>
      <div className="grid gap-2" data-connect-sample={t.id}>
        {entries.map((e) => (
          <FeedCard key={e.key} e={e} group={SAMPLE_GROUP} tags={tags} open={false} onOpen={() => undefined} />
        ))}
      </div>
    </KitSection>
  );
}

/**
 * 切点 ui.connect.templates (#705): 任务框上方的模板标签 (服务端下发, 只列这种 Agent 能用的, 顺序照配置); 第一个 "自己写" 是不用模板 (默认);
 * 在读画 KitLoading, 没读到画 KitError 带重试, 空清单不画; 换成模板时存下了自己写的字就提示怎么换回。
 */
export function ConnectTemplates({ list, error, retry, value, draft, disabled, onChange }: { list: AgentTemplate[] | undefined; error?: string; retry: () => void; value: string | null; draft: string; disabled: boolean; onChange: (id: string | null) => void }) {
  if (list && !list.length) return null;
  return (
    <div data-connect-templates={error !== undefined ? "error" : list ? (value ?? "") : "loading"}>
      <KitSection title={TEMPLATE_PICK} summary={value && draft.trim() ? TEMPLATE_DRAFT_KEPT : undefined}>
        {list ? (
          <KitChips label={TEMPLATE_PICK} wrap all={TEMPLATE_NONE} options={list.map((t) => ({ value: t.id, label: t.name, disabled }))} value={value} onChange={onChange} />
        ) : error !== undefined ? (
          <KitError title={TEMPLATE_LOAD_FAIL} reason={error} onRetry={retry} />
        ) : (
          <KitLoading chips={LOADING_CHIPS} label={TEMPLATE_PICK} />
        )}
      </KitSection>
    </div>
  );
}
