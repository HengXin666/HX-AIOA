import { Button } from "@hx/ui/ui/button";
import { useTheme, type ThemeMode } from "@hx/ui/theme";
import type { ReactNode } from "react";
import { EXT_LINK_LOOK_DEFAULT, EXT_LINK_LOOK_TEXT, EXT_LINK_LOOKS, EXT_LINK_SWITCH_TEXT, type ExtLinkLook, TOPIC_REF_BODIES, TOPIC_REF_BODY_DEFAULT, TOPIC_REF_BODY_TEXT, TOPIC_REF_LOOK_DEFAULT, TOPIC_REF_LOOK_TEXT, TOPIC_REF_LOOKS, TURN_LAYOUT_DEFAULT, TURN_LAYOUT_PREF_POINT, TURN_LAYOUT_TEXT, TURN_LAYOUT_TITLE, TURN_LAYOUTS, type TopicRefBody, type TopicRefLook, type TurnLayout } from "@hx-aioa/protocol";
import { HostLookPreview } from "../resources/HostLookPreview";
import { appearance, useThemeCatalog, CHAT_LOOK_DEFAULT, CHAT_LOOKS, chatLookOf, HOST_LOOK_DEFAULT, HOST_LOOKS, hostLookOf, type HostLook, extLinkPrefsOf, topicRefBodyOf, topicRefLookOf, turnLayoutPref, useAppearance, type ChatLook } from "../../core/appearance";
import { APPEARANCE } from "../../core/theme.gen";
import { Group } from "./parts";
import { KitSegment } from "../kit";
import { TopicRefPreview } from "./TopicRefPreview";
import { ExtLinkPreview } from "./ExtLinkPreview";
import { TurnLayoutPreview } from "./TurnLayoutPreview";
import { CHAT_FLOW_DEFAULT, CHAT_FLOW_TEXT, CHAT_FLOWS, CHAT_INFO_LOOKS, CHAT_INFO_LOOK_TEXT, chatFlowOf, chatInfoLookOf, type ChatFlow, type ChatInfoLook } from "../../core/appearance";
import { setChatInfoLook } from "../chat/ui25810/look";
import { InfoLookPreview } from "../chat/ui25810/InfoLookPreview";

const MODES: { value: ThemeMode; label: string }[] = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
];
// 主题: 内置默认 (core: 默认主题) + 已启用主题插件给的; 选一个深浅两边同用 (外观页重做前的最小入口)
const DEFAULT = "default";
const DEFAULT_THEME_TEXT = "内置";
// 消息行排法: QQ 左右气泡是默认 (#803), 时间线 (Multica: 头像 + 名字与时间一行, 正文不套气泡) 可选
const CHAT_LOOK_TEXT: Record<ChatLook, string> = { qq: "QQ 气泡", multica: "时间线" };
// 主机墙排法 (#34257): 行 (哪吒式) 是默认, 卡片 (原探针卡), 表格 (Beszel 式)
const HOST_LOOK_TEXT: Record<HostLook, string> = { card: "卡片 (推荐)", list: "列表" };

function Choice({ value, set, items }: { value: string; set: (v: string) => void; items: { value: string; label: ReactNode }[] }) {
  return (
    <KitSegment label="外观" value={value} onChange={set} options={items} className="flex-wrap" />
  );
}

// 默认是前景色 (黑 / 白), 不写死色值
const Swatch = ({ color }: { color?: string }) => <span aria-hidden className="size-3 rounded-full bg-foreground" style={color ? { background: color } : undefined} />;

// 外观 (对照安卓 AppearancePage): 合成顺序 HX-UI seed 皮肤 -> core: 默认主题 -> 选中的主题 -> 这里的强调色 / 圆角 / 紧凑 (#230, 切点 ui.theme.resolve);
// HX-UI 的配色预设已删 (#780), data-theme 与皮肤由 ThemeHost 固定
export default function Look() {
  const { mode, setMode } = useTheme();
  const user = useAppearance();
  const catalog = useThemeCatalog();
  const themeId = user.theme?.dark ?? user.theme?.light;
  const infoV = chatInfoLookOf(user);
  return (
    <>
      <Group title="明暗">
        <Choice value={mode} set={(v) => setMode(v as ThemeMode)} items={MODES} />
      </Group>
      <Group title="主题">
        <Choice
          value={themeId && catalog[themeId] ? themeId : DEFAULT}
          set={(v) => appearance.set({ theme: v === DEFAULT ? null : { dark: v, light: v } })}
          items={[{ value: DEFAULT, label: DEFAULT_THEME_TEXT }, ...Object.entries(catalog).map(([id, t]) => ({ value: id, label: t.name }))]}
        />
      </Group>
      <Group title="聊天样式">
        <Choice
          value={chatLookOf(user)}
          set={(v) => appearance.set({ chat: v === CHAT_LOOK_DEFAULT ? null : (v as ChatLook) })}
          items={CHAT_LOOKS.map((k) => ({ value: k, label: CHAT_LOOK_TEXT[k] }))}
        />
      </Group>
      <Group title="议题引用">
        <Choice
          value={topicRefLookOf(user)}
          set={(v) => appearance.set({ topicRef: v === TOPIC_REF_LOOK_DEFAULT ? null : (v as TopicRefLook) })}
          items={TOPIC_REF_LOOKS.map((k) => ({ value: k, label: TOPIC_REF_LOOK_TEXT[k] }))}
        />
        <span className="text-xs text-muted-foreground">悬浮卡里的内容</span>
        <Choice
          value={topicRefBodyOf(user)}
          set={(v) => appearance.set({ topicRefBody: v === TOPIC_REF_BODY_DEFAULT ? null : (v as TopicRefBody) })}
          items={TOPIC_REF_BODIES.map((k) => ({ value: k, label: TOPIC_REF_BODY_TEXT[k] }))}
        />
        <TopicRefPreview look={topicRefLookOf(user)} body={topicRefBodyOf(user)} />
      </Group>
      {/* 外部链接 (#1852): 四种版式 (默认胶囊) + 三个开关, 下面按选中的预览; 选回默认就不存 */}
      <Group title="外部链接">
        <Choice
          value={extLinkPrefsOf(user).look}
          set={(v) => appearance.set({ extLink: v === EXT_LINK_LOOK_DEFAULT ? null : (v as ExtLinkLook) })}
          items={EXT_LINK_LOOKS.map((k) => ({ value: k, label: EXT_LINK_LOOK_TEXT[k] }))}
        />
        {(Object.keys(EXT_LINK_SWITCH_TEXT) as (keyof typeof EXT_LINK_SWITCH_TEXT)[]).map((k) => (
          <div key={k} className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{EXT_LINK_SWITCH_TEXT[k]}</span>
            <Choice value={user[k] === false ? "off" : "on"} set={(v) => appearance.set({ [k]: v === "off" ? false : null })} items={[{ value: "on", label: "开" }, { value: "off", label: "关" }]} />
          </div>
        ))}
        <ExtLinkPreview prefs={extLinkPrefsOf(user)} />
      </Group>
      {/* 云 Agent 群消息版式 (#1835, 切点 ui.settings.turn-layout): 两种各带一张示意预览, 默认 顶到最新 */}
      <div className="contents" data-point={TURN_LAYOUT_PREF_POINT}>
        <Group title={TURN_LAYOUT_TITLE}>
          <Choice
            value={turnLayoutPref(user)}
            set={(v) => appearance.set({ turn: v === TURN_LAYOUT_DEFAULT ? null : (v as TurnLayout) })}
            items={TURN_LAYOUTS.map((k) => ({ value: k, label: TURN_LAYOUT_TEXT[k] }))}
          />
          <TurnLayoutPreview value={turnLayoutPref(user)} />
        </Group>
      </div>
      {/* #25810: 群头 / 议题卡 / Agent 状态条的版式, 默认卡片; 选回默认就不存 */}
      <Group title="群聊信息">
        <Choice value={infoV} set={(v) => setChatInfoLook(v as ChatInfoLook)} items={CHAT_INFO_LOOKS.map((k) => ({ value: k, label: CHAT_INFO_LOOK_TEXT[k] }))} />
        <InfoLookPreview look={infoV} />
        {/* #2340: 群流 一件事一张卡 (默认) / 逐条 (旧排法); 选回默认就不存 */}
        <span className="text-xs text-muted-foreground">群流</span>
        <Choice value={chatFlowOf(user)} set={(v) => appearance.set({ chatFlow: v === CHAT_FLOW_DEFAULT ? null : (v as ChatFlow) })} items={CHAT_FLOWS.map((k) => ({ value: k, label: CHAT_FLOW_TEXT[k] }))} />
      </Group>
      <Group title="主机墙样式">
        <Choice
          value={hostLookOf(user)}
          set={(v) => appearance.set({ hosts: v === HOST_LOOK_DEFAULT ? null : (v as HostLook) })}
          items={HOST_LOOKS.map((k) => ({ value: k, label: HOST_LOOK_TEXT[k] }))}
        />
        <HostLookPreview look={hostLookOf(user)} />
      </Group>
      <Group title="强调色">
        <Choice
          value={user.accent ?? DEFAULT}
          set={(v) => appearance.set({ accent: v === DEFAULT ? null : v })}
          items={[{ value: DEFAULT, label: <><Swatch />默认</> }, ...APPEARANCE.accents.map((c) => ({ value: c, label: <Swatch color={c} /> }))]}
        />
      </Group>
      <Group title="圆角">
        <Choice
          value={user.radius === null ? DEFAULT : String(user.radius)}
          set={(v) => appearance.set({ radius: v === DEFAULT ? null : Number(v) })}
          items={[{ value: DEFAULT, label: "默认" }, ...APPEARANCE.radius.map((r) => ({ value: String(r), label: String(r) }))]}
        />
      </Group>
      <Group title="密度">
        <Choice value={user.compact ? "compact" : DEFAULT} set={(v) => appearance.set({ compact: v === "compact" })} items={[{ value: DEFAULT, label: "标准" }, { value: "compact", label: "紧凑" }]} />
      </Group>
      <div>
        <Button variant="outline" size="sm" onClick={() => appearance.reset()}>
          恢复默认
        </Button>
      </div>
    </>
  );
}
