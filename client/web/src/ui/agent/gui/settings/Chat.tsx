import { RadioGroup, RadioGroupCard } from "@hx/ui/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { isMac } from "../../../../agentgui/keybindings";
import { agPrefs, useAgPrefs, type SendKey, type ToolMode } from "../../../../agentgui/prefs";
import { SEND_KEY } from "../../../../agentgui/send-key";
import { KitRow, KitRowGroup } from "../../../kit";
import { ResetCtl, Section } from "./Row";

// 对话 (同 t3code ChatSettingsPanel: 发送键, 工具调用可见度; 过程展开照 DSH 的显示设置); 都存本机
const TOOL_MODES: { value: ToolMode; title: string; desc: string }[] = [
  { value: "grouped", title: "分组 (默认)", desc: "连续的工具调用与思考折成一行 \"已处理 N 秒\", 点开看每一步" },
  { value: "flat", title: "逐条", desc: "每个工具调用单独一行, 不折叠" },
  { value: "hide-success", title: "藏起成功的", desc: "只露出失败与等你处理的调用, 成功的不占地方" },
  { value: "zen", title: "只看结论", desc: "过程全部收起, 只留回答正文" },
];
const DISPLAY = [
  { key: "openWhileStreaming", title: "生成中展开过程", desc: "工具调用与思考在跑的时候自动展开, 看得到每一步", def: true },
  { key: "collapseWhenDone", title: "完成后自动收起", desc: "一段过程结束后收成一行; 关掉则保持展开", def: true },
  { key: "keepReasoningOpen", title: "思考链一直展开", desc: "思考过程不折叠, 生成中和完成后都直接显示全文", def: false },
] as const;

export function ChatPanel() {
  const p = useAgPrefs();
  const mod = isMac() ? "⌘" : "Ctrl";
  const sendKeys: { value: SendKey; label: string }[] = [
    { value: SEND_KEY.enter, label: "回车 (默认)" },
    { value: SEND_KEY.multi, label: `多行时 ${mod}+回车` },
    { value: SEND_KEY.mod, label: `总是 ${mod}+回车` },
  ];
  const send = p.sendKey ?? SEND_KEY.enter;
  return (
    <>
      <Section title="输入框">
        <KitRowGroup inset={false}>
          <KitRow
            title="发送键"
            sub={send === SEND_KEY.enter ? "回车发送, Shift+回车换行" : send === SEND_KEY.mod ? `${mod}+回车发送, 回车换行` : `一行时回车发送; 有多行后回车换行, ${mod}+回车发送`}
            actions={<ResetCtl title="发送键" onReset={send !== SEND_KEY.enter ? () => agPrefs.setSendKey(SEND_KEY.enter) : undefined}><Select value={send} onValueChange={(v) => agPrefs.setSendKey(v as SendKey)}>
                <SelectTrigger size="sm" className="w-44" aria-label="发送键">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sendKeys.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select></ResetCtl>}
          />
        </KitRowGroup>
      </Section>
      <Section title="工具调用" sub="对话里的工具调用与思考过程怎么显示">
        <RadioGroup value={p.toolMode ?? "grouped"} onValueChange={(v) => agPrefs.setToolMode(v as ToolMode)} className="grid grid-cols-2 gap-2">
          {TOOL_MODES.map((m) => (
            <RadioGroupCard key={m.value} value={m.value} title={m.title} description={m.desc} />
          ))}
        </RadioGroup>
      </Section>
      <Section title="过程展开" sub="分组模式下, 一段过程什么时候展开 / 收起">
        <KitRowGroup inset={false}>
          {DISPLAY.map((d) => (
            <KitRow
              key={d.key}
              title={d.title}
              sub={d.desc}
              actions={<Switch aria-label={d.title} checked={p.display?.[d.key] ?? d.def} onCheckedChange={(v) => agPrefs.setDisplay({ [d.key]: v })} />}
            />
          ))}
        </KitRowGroup>
      </Section>
    </>
  );
}
