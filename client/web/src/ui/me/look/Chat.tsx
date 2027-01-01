import { EXT_LINK_LOOK_DEFAULT, EXT_LINK_LOOK_TEXT, EXT_LINK_LOOKS, EXT_LINK_SWITCH_TEXT, type ExtLinkLook, TOPIC_REF_BODIES, TOPIC_REF_BODY_DEFAULT, TOPIC_REF_BODY_TEXT, TOPIC_REF_LOOK_DEFAULT, TOPIC_REF_LOOK_TEXT, TOPIC_REF_LOOKS, TURN_LAYOUT_DEFAULT, TURN_LAYOUT_PREF_POINT, TURN_LAYOUT_TEXT, TURN_LAYOUT_TITLE, TURN_LAYOUTS, type TopicRefBody, type TopicRefLook, type TurnLayout } from "@hx-aioa/protocol";
import { MessagesSquare } from "lucide-react";
import type { ReactNode } from "react";
import { appearance, CHAT_FLOW_DEFAULT, CHAT_FLOW_TEXT, CHAT_FLOWS, CHAT_INFO_LOOK_TEXT, CHAT_INFO_LOOKS, CHAT_LOOK_DEFAULT, CHAT_LOOKS, chatFlowOf, chatInfoLookOf, chatLookPick, extLinkPrefsOf, HOST_LOOK_DEFAULT, HOST_LOOKS, hostLookOf, topicRefBodyOf, topicRefLookOf, turnLayoutPref, useAppearance, type ChatFlow, type ChatInfoLook, type ChatLook, type HostLook } from "../../../core/appearance";
import { KitBlock, KitSection, KitSegment } from "../../kit";
import { HostLookPreview } from "../../resources/HostLookPreview";
import { InfoLookPreview } from "../../chat/ui25810/InfoLookPreview";
import { setChatInfoLook } from "../../chat/ui25810/look";
import { ExtLinkPreview } from "../ExtLinkPreview";
import { TopicRefPreview } from "../TopicRefPreview";
import { TurnLayoutPreview } from "../TurnLayoutPreview";

// 消息行排法: QQ 左右气泡是默认 (#803), 时间线 (Multica: 头像 + 名字与时间一行, 正文不套气泡) 可选; 静是安卓群聊的新稿排法, 网页按时间线画
const CHAT_LOOK_TEXT: Record<ChatLook, string> = { qq: "QQ 气泡", multica: "时间线", still: "静 (App; 网页按时间线)" };
// 主机墙排法 (#34257): 卡片 (默认) / 列表
const HOST_LOOK_TEXT: Record<HostLook, string> = { card: "卡片 (推荐)", list: "列表" };
const SUB = "text-xs text-muted-foreground";

function Choice({ label, value, set, items }: { label: string; value: string; set: (v: string) => void; items: { value: string; label: ReactNode }[] }) {
  return <KitSegment label={label} value={value} onChange={set} options={items} className="flex-wrap" />;
}

/** 外观 → 聊天: 原外观页的聊天与列表选项原样保留 (选回默认就不存), 每项下面按选中的预览。 */
export function Chat() {
  const user = useAppearance();
  const infoV = chatInfoLookOf(user);
  const ext = extLinkPrefsOf(user);
  return (
    <KitBlock title="聊天与列表" icon={<MessagesSquare />} hint="消息, 引用, 链接与主机墙的排法">
      <div className="flex flex-col gap-5">
      <KitSection title="聊天样式">
        <Choice label="聊天样式" value={chatLookPick(user)} set={(v) => appearance.set({ chat: v === CHAT_LOOK_DEFAULT ? null : (v as ChatLook) })} items={CHAT_LOOKS.map((k) => ({ value: k, label: CHAT_LOOK_TEXT[k] }))} />
      </KitSection>
      <KitSection title="议题引用">
        <Choice label="议题引用" value={topicRefLookOf(user)} set={(v) => appearance.set({ topicRef: v === TOPIC_REF_LOOK_DEFAULT ? null : (v as TopicRefLook) })} items={TOPIC_REF_LOOKS.map((k) => ({ value: k, label: TOPIC_REF_LOOK_TEXT[k] }))} />
        <span className={SUB}>悬浮卡里的内容</span>
        <Choice label="悬浮卡里的内容" value={topicRefBodyOf(user)} set={(v) => appearance.set({ topicRefBody: v === TOPIC_REF_BODY_DEFAULT ? null : (v as TopicRefBody) })} items={TOPIC_REF_BODIES.map((k) => ({ value: k, label: TOPIC_REF_BODY_TEXT[k] }))} />
        <TopicRefPreview look={topicRefLookOf(user)} body={topicRefBodyOf(user)} />
      </KitSection>
      {/* 外部链接 (#1852): 四种版式 (默认胶囊) + 三个开关, 下面按选中的预览 */}
      <KitSection title="外部链接">
        <Choice label="外部链接" value={ext.look} set={(v) => appearance.set({ extLink: v === EXT_LINK_LOOK_DEFAULT ? null : (v as ExtLinkLook) })} items={EXT_LINK_LOOKS.map((k) => ({ value: k, label: EXT_LINK_LOOK_TEXT[k] }))} />
        {(Object.keys(EXT_LINK_SWITCH_TEXT) as (keyof typeof EXT_LINK_SWITCH_TEXT)[]).map((k) => (
          <div key={k} className="flex flex-wrap items-center justify-between gap-3">
            <span className={SUB}>{EXT_LINK_SWITCH_TEXT[k]}</span>
            <Choice label={EXT_LINK_SWITCH_TEXT[k]} value={user[k] === false ? "off" : "on"} set={(v) => appearance.set({ [k]: v === "off" ? false : null })} items={[{ value: "on", label: "开" }, { value: "off", label: "关" }]} />
          </div>
        ))}
        <ExtLinkPreview prefs={ext} />
      </KitSection>
      {/* 云 Agent 群消息版式 (#1835, 切点 ui.settings.turn-layout): 两种各带一张示意预览, 默认 顶到最新 */}
      <div className="contents" data-point={TURN_LAYOUT_PREF_POINT}>
        <KitSection title={TURN_LAYOUT_TITLE}>
          <Choice label={TURN_LAYOUT_TITLE} value={turnLayoutPref(user)} set={(v) => appearance.set({ turn: v === TURN_LAYOUT_DEFAULT ? null : (v as TurnLayout) })} items={TURN_LAYOUTS.map((k) => ({ value: k, label: TURN_LAYOUT_TEXT[k] }))} />
          <TurnLayoutPreview value={turnLayoutPref(user)} />
        </KitSection>
      </div>
      {/* #25810: 群头 / 议题卡 / Agent 状态条的版式, 默认卡片; #2340: 群流 一件事一张卡 (默认) / 逐条 */}
      <KitSection title="群聊信息">
        <Choice label="群聊信息" value={infoV} set={(v) => setChatInfoLook(v as ChatInfoLook)} items={CHAT_INFO_LOOKS.map((k) => ({ value: k, label: CHAT_INFO_LOOK_TEXT[k] }))} />
        <InfoLookPreview look={infoV} />
        <span className={SUB}>群流</span>
        <Choice label="群流" value={chatFlowOf(user)} set={(v) => appearance.set({ chatFlow: v === CHAT_FLOW_DEFAULT ? null : (v as ChatFlow) })} items={CHAT_FLOWS.map((k) => ({ value: k, label: CHAT_FLOW_TEXT[k] }))} />
      </KitSection>
      <KitSection title="主机墙样式">
        <Choice label="主机墙样式" value={hostLookOf(user)} set={(v) => appearance.set({ hosts: v === HOST_LOOK_DEFAULT ? null : (v as HostLook) })} items={HOST_LOOKS.map((k) => ({ value: k, label: HOST_LOOK_TEXT[k] }))} />
        <HostLookPreview look={hostLookOf(user)} />
      </KitSection>
      </div>
    </KitBlock>
  );
}
