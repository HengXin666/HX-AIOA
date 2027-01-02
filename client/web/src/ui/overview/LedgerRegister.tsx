import { parseLedgerRegister, type LedgerRegister } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { Plus } from "lucide-react";
import { useState } from "react";
import { KitOverlay, kitToast } from "../kit";

// 手工登记一句 (#2622): hxoa / Hark 派的活不经群消息, 主人或 leader 在这里补一行; 多个值用逗号或空格隔开
export type LedgerRegisterFn = (input: LedgerRegister) => Promise<void>;
const TITLE = "登记";
const SPLIT = /[\s,，、]+/;
const EMPTY = { text: "", agents: "", issues: "", prs: "", entry: "", shots: "" };
type Draft = typeof EMPTY;

const words = (s: string) => s.split(SPLIT).filter(Boolean);
const numbers = (s: string) => words(s).map((w) => Number(w.replace(/^#/, "")));

function parse(d: Draft): LedgerRegister | string {
  const n = [...numbers(d.issues), ...numbers(d.prs)];
  if (n.some((x) => !Number.isInteger(x) || x <= 0)) return "issue / PR 号写数字, 如 2622 或 #2622";
  return parseLedgerRegister({ text: d.text, agents: words(d.agents), issues: numbers(d.issues), prs: numbers(d.prs), entry: d.entry, shots: words(d.shots) });
}

/** 页头的 登记 按钮与弹窗: 原话, 派给谁, issue / PR 号, 入口, 截图地址; 提交成功关窗, 失败原因留在框里。 */
export function LedgerRegisterButton({ onRegister }: { onRegister: LedgerRegisterFn }) {
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<Draft>(EMPTY);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setD((p) => ({ ...p, [k]: e.target.value }));
  const submit = async () => {
    const x = parse(d);
    if (typeof x === "string") return setErr(x);
    setBusy(true);
    try {
      await onRegister(x);
      (setOpen(false), setD(EMPTY), setErr(""));
      kitToast.success("已登记");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} data-ledger-register="">
        <Plus />
        {TITLE}
      </Button>
      <KitOverlay
        open={open}
        onClose={() => setOpen(false)}
        title="登记一件事"
        description="不经群消息派的活 (hxoa, Hark 对话) 在这里补一行, 之后在盘面上验收"
        action={{ label: TITLE, disabled: busy || !d.text.trim() }}
        onSubmit={() => void submit()}
      >
        <Field label="原话" required error={err || undefined}>
          <Textarea rows={2} value={d.text} onChange={set("text")} placeholder="主人怎么说的, 原样贴" />
        </Field>
        <Field label="派给谁" description="Agent 名, 多个用逗号隔开">
          <Input value={d.agents} onChange={set("agents")} placeholder="cloud-V2, cloud-wx" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="issue 号">
            <Input value={d.issues} onChange={set("issues")} placeholder="2622" />
          </Field>
          <Field label="PR 号">
            <Input value={d.prs} onChange={set("prs")} placeholder="2630" />
          </Field>
        </div>
        <Field label="入口" description="站内地址 #/ 开头, 或 https 地址; 盘面上的 去实操 直达这里">
          <Input value={d.entry} onChange={set("entry")} placeholder="#/overview/ledger" />
        </Field>
        <Field label="截图地址" description="https 图片地址, 多张换行或逗号隔开">
          <Textarea rows={2} value={d.shots} onChange={set("shots")} placeholder="https://raw.githubusercontent.com/..." />
        </Field>
      </KitOverlay>
    </>
  );
}
