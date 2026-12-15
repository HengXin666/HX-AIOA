import { DEFAULT_FEED_TAGS, TEMPLATE_NONE, TEMPLATE_PICK, TEMPLATE_SAMPLE, templateCadence, type AgentTemplate } from "@hx-aioa/protocol";
import { Spin } from "@hx/ui/ui/spin";
import { useMemo, useState } from "react";
import type { Message } from "../../../core/chats";
import { feedEntries } from "../../../core/feed-items";
import { KitChips, KitSection } from "../../kit";
import { FeedCard } from "../feed/FeedCard";

// 示例条目不属于任何群, 不读反馈信号
const SAMPLE_GROUP = "";

/** 示例产物: 模板的 sample 当成刚收到的一条推送, 用信息流同一张卡 (切点 ui.feed.card) 只读画出。 */
function TemplateSample({ t }: { t: AgentTemplate }) {
  const [open, setOpen] = useState<string | null>(null);
  const entries = useMemo(() => feedEntries([{ id: `tpl-${t.id}`, seq: 0, ts: Date.now(), kind: "event", source: { id: `tpl:${t.id}`, name: t.sample.source ?? t.name }, data: { title: t.name, feed: t.sample } } as unknown as Message]), [t]);
  return (
    <KitSection title={TEMPLATE_SAMPLE} summary={`${t.line} · ${templateCadence(t)}`}>
      <div className="grid gap-2" data-connect-sample={t.id}>
        {entries.map((e) => (
          <FeedCard key={e.key} e={e} group={SAMPLE_GROUP} tags={DEFAULT_FEED_TAGS} open={open === e.key} onOpen={(v) => setOpen(v ? e.key : null)} />
        ))}
      </div>
    </KitSection>
  );
}

/**
 * 切点 ui.connect.templates (#705): 任务框上方的模板标签 (服务端下发, 只列这种 Agent 能用的, 顺序照配置) 与选中后的示例产物;
 * 第一个 "自己写" 是不用模板 (默认); list 为 undefined 时在读, 空清单不画。
 */
export function ConnectTemplates({ list, value, disabled, onChange }: { list: AgentTemplate[] | undefined; value: string | null; disabled: boolean; onChange: (id: string | null) => void }) {
  if (list && !list.length) return null;
  const chosen = list?.find((t) => t.id === value);
  return (
    <div className="flex flex-col gap-3" data-connect-templates={value ?? ""}>
      <KitSection title={TEMPLATE_PICK}>
        {list ? (
          <KitChips label={TEMPLATE_PICK} wrap all={TEMPLATE_NONE} options={list.map((t) => ({ value: t.id, label: t.name, disabled }))} value={value} onChange={onChange} />
        ) : (
          <div className="flex h-8 items-center">
            <Spin size="md" variant="ring" />
          </div>
        )}
      </KitSection>
      {chosen && <TemplateSample t={chosen} />}
    </div>
  );
}
