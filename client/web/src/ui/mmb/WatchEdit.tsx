import { checkMmbWatch, MMB_CATS, type MmbCat, type MmbWatch } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Field } from "@hx/ui/ui/field";
import { Input } from "@hx/ui/ui/input";
import { Label } from "@hx/ui/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { Switch } from "@hx/ui/ui/switch";
import { useState } from "react";
import { toast } from "sonner";
import { mmb } from "../../core/mmb";
import { CAT_LABEL, CAT_NONE, splitWords } from "./model";

type Form = { title: string; kw: string; cat: string; min: string; max: string; must: string; not: string; target: string; on: boolean };
const numText = (n?: number) => (n === undefined ? "" : String(n));
const numOf = (s: string) => (s.trim() === "" ? undefined : Number(s));

function formOf(w?: MmbWatch): Form {
  return { title: w?.title ?? "", kw: w?.kw ?? "", cat: w?.cat ?? CAT_NONE, min: numText(w?.min), max: numText(w?.max), must: w?.must?.join(" ") ?? "", not: w?.not?.join(" ") ?? "", target: numText(w?.target), on: w?.on ?? true };
}

function bodyOf(f: Form, old?: MmbWatch): MmbWatch {
  const b: MmbWatch = {
    title: f.title.trim(),
    kw: f.kw.trim(),
    cat: f.cat === CAT_NONE ? undefined : (f.cat as MmbCat),
    min: numOf(f.min),
    max: numOf(f.max),
    must: splitWords(f.must),
    not: splitWords(f.not),
    target: numOf(f.target),
    on: f.on,
    created: old?.created ?? Date.now(),
  };
  for (const k of Object.keys(b) as (keyof MmbWatch)[]) if (b[k] === undefined) delete b[k];
  return b;
}

/** 新建 / 编辑监控项: 名称, 搜索词, 分类, 价格区间, 必须有 / 排除的词, 目标价, 启用。 */
export function WatchEdit({ id, old, onClose }: { id: string; old?: MmbWatch; onClose: () => void }) {
  const [f, setF] = useState<Form>(() => formOf(old));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = () => {
    const body = bodyOf(f, old);
    const err = checkMmbWatch(body);
    if (err) return void toast.error(err);
    void mmb.save(id, body, !old);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{old ? "编辑监控项" : "新建监控项"}</DialogTitle>
          <DialogDescription>采集器按搜索词在慢慢买查全网报价, 再按下面的条件挑出最低价。</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
          <Field label="名称">
            <Input autoFocus value={f.title} placeholder="如 小米 18 Fold 16+512" onChange={(e) => set("title", e.target.value)} />
          </Field>
          <Field label="搜索词" description="在慢慢买里搜的词, 越具体越准">
            <Input value={f.kw} onChange={(e) => set("kw", e.target.value)} />
          </Field>
          <Field label="分类">
            <Select value={f.cat} onValueChange={(v) => set("cat", v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CAT_NONE}>不分类</SelectItem>
                {MMB_CATS.map((c) => (
                  <SelectItem key={c} value={c}>
                    {CAT_LABEL[c]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="价格区间" description="只看这个区间里的报价, 过滤配件与整机混搜">
            <div className="flex items-center gap-2">
              <Input type="number" min={0} placeholder="最低" value={f.min} onChange={(e) => set("min", e.target.value)} />
              <span className="text-muted-foreground">-</span>
              <Input type="number" min={0} placeholder="最高" value={f.max} onChange={(e) => set("max", e.target.value)} />
            </div>
          </Field>
          <Field label="标题必须有" description="多个词用空格或逗号分开, 全部都要有">
            <Input value={f.must} placeholder="如 16GB 512GB" onChange={(e) => set("must", e.target.value)} />
          </Field>
          <Field label="标题排除" description="出现任一个就跳过">
            <Input value={f.not} placeholder="如 二手 官换 壳" onChange={(e) => set("not", e.target.value)} />
          </Field>
          <Field label="目标价" description="最低价跌到这里时提醒">
            <Input type="number" min={0} value={f.target} onChange={(e) => set("target", e.target.value)} />
          </Field>
          <Label className="flex items-center justify-between text-sm text-foreground">
            启用
            <Switch size="sm" checked={f.on} onCheckedChange={(v) => set("on", v)} />
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button className="ml-auto" disabled={!f.title.trim() || !f.kw.trim()} onClick={save}>
            保存
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
