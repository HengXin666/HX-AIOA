import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Textarea } from "@hx/ui/ui/textarea";
import { useEffect, useState } from "react";
import { addSource, importPlugin, importedText } from "../../../core/plugin-sources";
import { MenuRow, errText } from "../../project/parts";

// 市场源页的加号 (#118): 一个弹层, 先用菜单选加什么, 再填链接或粘贴清单
export type AddKind = "source" | "link" | "paste";

const KINDS = [
  { value: "source", label: "市场源", hint: "GitHub 仓库或放着 index.json 的目录" },
  { value: "link", label: "导入插件 (链接)", hint: "插件目录或 plugin.json 的链接" },
  { value: "paste", label: "导入插件 (粘贴)", hint: "粘贴 plugin.json 与提示词" },
] as const;

const PLACEHOLDER: Record<AddKind, string> = {
  source: "https://github.com/用户/仓库",
  link: "https://github.com/用户/仓库/tree/main/plugins/作者.名字",
  paste: "",
};

export function AddSourceDialog({ open, kind: initial, onOpenChange, onDone }: { open: boolean; kind: AddKind; onOpenChange: (open: boolean) => void; onDone: (text: string) => void }) {
  const [kind, setKind] = useState<AddKind>(initial);
  const [link, setLink] = useState("");
  const [manifest, setManifest] = useState("");
  const [prompt, setPrompt] = useState("");
  const [readme, setReadme] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    setKind(initial);
    setErr("");
  }, [open, initial]);
  const ready = kind === "paste" ? manifest.trim() !== "" : link.trim() !== "";
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setErr("");
    try {
      if (kind === "source") {
        const s = await addSource(link.trim());
        onDone(`已添加市场源 ${s.name}`);
      } else {
        const r = await importPlugin(kind === "link" ? { link: link.trim() } : { manifest, prompt, readme });
        onDone(importedText(r));
      }
      setLink("");
      setManifest("");
      setPrompt("");
      setReadme("");
      onOpenChange(false);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>添加市场源或导入插件</DialogTitle>
          <DialogDescription>导入的插件存在本部署里, 有版本号, 同样要逐个放行才对账号可见; 更新就升版本再导入一次。</DialogDescription>
        </DialogHeader>
        <MenuRow title="添加什么" value={kind} choices={KINDS} onPick={(v) => (setKind(v), setErr(""))} />
        {kind === "paste" ? (
          <>
            <Field label="plugin.json">
              <Textarea autoFocus rows={6} value={manifest} placeholder='{ "id": "作者.名字", "version": "1.0.0", ... }' onChange={(e) => setManifest(e.target.value)} />
            </Field>
            <Field label="提示词 (清单 prompt 指向的文件)">
              <Textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
            </Field>
            <Field label="介绍 (可选, 清单 readme 指向的文件)">
              <Textarea rows={2} value={readme} onChange={(e) => setReadme(e.target.value)} />
            </Field>
          </>
        ) : (
          <Input autoFocus value={link} placeholder={PLACEHOLDER[kind]} onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void submit()} />
        )}
        {err && <p className="text-xs text-destructive">{err}</p>}
        <DialogFooter>
          <Button size="sm" disabled={!ready || busy} onClick={() => void submit()}>
            {kind === "source" ? "添加" : "导入"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
