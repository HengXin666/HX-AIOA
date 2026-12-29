import { AVATAR_PACK_ITEMS_MAX, AVATAR_PACK_NAME_MAX, POINT_UI_SETTINGS_AVATARS, type AvatarHolder, type AvatarKind, type AvatarPack, type AvatarPackFor, type AvatarState } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { FileArchive, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { putAvatar } from "../../core/account";
import { avatarState, useAvatarState } from "../../core/avatar-state";
import { conflictRows, fromText, GLYPH_TEXT, itemShown, KIND_FULL, KIND_TEXT, SOURCE_TEXT, unifyPlan, usedBy, usersOf } from "../../core/avatar-state-model";
import { readZip } from "../../core/zip-read";
import { KitAvatar, KitAvatarStack, KitChips, KitConfirm, KitLoading, KitNotice, KitOverlay, KitQuiet, KitRow, KitRowGroup, KitSegment, kitToast, useKitImagePicker, useKitMenu, type KitMenuItem, type KitPicked } from "../kit";
import { AvatarPickDialog, shownFace } from "../people/AvatarPickDialog";
import { MenuRow } from "../project/parts";
import { Group } from "./parts";

// 设置 → 常用 → 头像 (#2123, 切点 ui.settings.avatars): 数据只读写服务端 avatar-state (core/avatar-state.ts, 契约 protocol/src/v1/avatar.ts)。
// 头像包 (内置 / 我的 / 插件) 列表与详情 (改名, 加图, 删图: 在用的先确认), 新建与导入 (多张图或 zip, zip 在浏览器里解包), 每类对象没设头像时用哪个包,
// 谁在用 (按种类筛, 账号下各用各的提示一键统一), 点一行开换头像窗口 (ui/people/AvatarPickDialog.tsx, 群资料与接哪个账号的右键同一个)。
// 截图: /?mock=settings&hash=%23/me/avatars  &pick=<holder> 换头像  &pack=<包 id> 包详情  &import=1 新建  &menu=agent 默认包下拉  &empty=1 还没有自己的包  &theme=light

const params = new URLSearchParams(location.search);
const GLYPH = "glyph";
const KINDS: AvatarKind[] = ["agent", "gateway", "sender"];
const FOR_TEXT: Record<AvatarPackFor, string> = { any: "都能用", agent: "只给接入 Agent", gateway: "只给云网关账号" };
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (at?: number) => (at ? `${new Date(at).getMonth() + 1}-${String(new Date(at).getDate()).padStart(2, "0")}` : "");

const packNote = (p: AvatarPack, s: AvatarState) => {
  if (p.source === "user") return `${p.at ? `上传于 ${day(p.at)} · ` : ""}${FOR_TEXT[p.for]} · 只有你和你的子号能用`;
  if (p.source === "plugin") return `插件 ${p.plugin ?? ""} 提供 · 停用插件后回到默认`;
  const def = KINDS.filter((k) => s.defaults[k] === p.id).map((k) => KIND_TEXT[k]);
  return `随应用发布${def.length ? ` · ${def.join("、")}的默认` : ""}`;
};

/** 选好的图逐张裁成正方形 (KitImagePicker 的 avatar 规格, 每张一个裁剪框, 取消的跳过) 再上传换 id。 */
function useAddImages() {
  const picker = useKitImagePicker();
  const crop = async (files: File[]): Promise<KitPicked[]> => {
    const out: KitPicked[] = [];
    for (const f of files) {
      const [one] = await picker.prepare([f], { crop: "avatar" }).catch(() => []);
      if (one) out.push(one);
    }
    return out;
  };
  const pick = async (): Promise<KitPicked[]> => {
    const raw = await picker.pick({ crop: "none", multiple: true }).catch((e: unknown) => (kitToast.error(`没选成: ${errText(e)}`), []));
    const files = raw.map((r) => (URL.revokeObjectURL(r.preview), new File([r.blob], r.name || "image", { type: r.mime })));
    return crop(files);
  };
  const zip = async (file: File): Promise<KitPicked[]> => {
    try {
      const r = await readZip(await file.arrayBuffer());
      if (r.skipped.length) kitToast(`跳过 ${r.skipped.length} 张 (加密或不支持的压缩方式)`);
      if (!r.images.length) {
        kitToast.error("zip 里没有图片 (认 png / jpg / webp / gif)");
        return [];
      }
      return crop(r.images.map((x) => new File([x.data as BlobPart], x.name, { type: x.mime })));
    } catch (e) {
      kitToast.error(`没读成 zip: ${errText(e)}`);
      return [];
    }
  };
  return { pick, zip };
}

const upload = (got: KitPicked[]) => Promise.all(got.map((g) => putAvatar(g.blob)));

export default function Avatars() {
  const s = useAvatarState();
  const [kind, setKind] = useState<AvatarKind | null>(null);
  const [pick, setPick] = useState<AvatarHolder | null>(params.get("pick") as AvatarHolder | null);
  const [open, setOpen] = useState<string | null>(params.get("pack"));
  const [importing, setImporting] = useState<"new" | "zip" | null>(params.has("import") ? "new" : null);
  useEffect(() => void avatarState.load(), []);
  if (!s) return <div data-point={POINT_UI_SETTINGS_AVATARS}><KitLoading rows={6} /></div>;

  const mine = s.packs.filter((p) => p.source === "user");
  const shown = s.holders.filter((h) => !kind || h.kind === kind);
  const choices = (k: AvatarKind) => [
    ...s.packs.filter((p) => p.items.length).map((p) => ({ value: p.id, label: `${p.name} · 按${k === "gateway" ? "账号 id" : k === "agent" ? "种子" : "来源"}`, hint: `${SOURCE_TEXT[p.source]} · ${p.items.length} 张` })),
    { value: GLYPH, label: GLYPH_TEXT, hint: k === "sender" ? "GitHub, 邮件这类按来源画图形" : "不套包: 认得品牌画品牌, 否则画中性图形" },
  ];
  const setDefault = (k: AvatarKind, v: string) =>
    void avatarState.setDefault(k, v === GLYPH ? null : v).then(
      () => kitToast.success(`${KIND_TEXT[k]} 没设头像时改用 ${s.packs.find((p) => p.id === v)?.name ?? GLYPH_TEXT}`),
      () => undefined,
    );
  const menuOpen = params.get("menu");

  return (
    <div className="flex flex-col gap-4" data-point={POINT_UI_SETTINGS_AVATARS}>
      <Group title="头像包">
        <p className="text-xs text-muted-foreground">接入 Agent 与云网关账号从同一组头像包里选。自己传一组图就是一个新包, 插件也能加包。</p>
        <KitRowGroup>
          {s.packs.map((p) => (
            <KitRow
              key={p.id}
              title={p.name}
              media={<KitAvatarStack people={p.items.slice(0, 4).map((item, i) => ({ face: shownFace(itemShown(p, item)), name: `${p.name} ${i + 1}` }))} max={4} size="default" />}
              sub={packNote(p, s)}
              lines={1}
              value={`${p.items.length} 张 · ${usedBy(s, p.id)} 个在用`}
              badges={[{ text: SOURCE_TEXT[p.source], tone: p.source === "user" ? "primary" : p.source === "plugin" ? "warning" : undefined }]}
              onOpen={() => setOpen(p.id)}
              attrs={{ "data-avatar-pack": p.id }}
            />
          ))}
        </KitRowGroup>
        {!mine.length && <KitQuiet>还没有自己的头像包。传一组图 (或一个 zip) 就能给 Agent 和网关账号用上。</KitQuiet>}
        {s.canEdit && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setImporting("new")}>
              <Plus /> 新建头像包
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setImporting("zip")}>
              <FileArchive /> 导入 zip
            </Button>
          </div>
        )}
      </Group>

      <Group title="没设头像时">
        <p className="text-xs text-muted-foreground">没单独换过的对象按 id 固定分到这个包里的一张, 换了包所有人跟着换, 单独换过的不动。</p>
        <KitRowGroup>
          {KINDS.map((k) => (
            <div key={k} data-menu-kind={k}>
              <MenuRow title={KIND_FULL[k]} value={s.defaults[k] ?? GLYPH} choices={choices(k)} disabled={!s.canEdit} onPick={(v) => setDefault(k, v)} />
            </div>
          ))}
        </KitRowGroup>
        {menuOpen && <AutoOpen kind={menuOpen} />}
      </Group>

      <Group title="谁在用">
        {s.conflicts.map((a) => (
          <Conflict key={a} s={s} acct={a} />
        ))}
        <KitChips
          label="来源"
          all="全部"
          allCount={s.holders.length}
          value={kind}
          onChange={setKind}
          options={KINDS.map((k) => ({ value: k, label: KIND_TEXT[k], count: s.holders.filter((h) => h.kind === k).length }))}
        />
        <KitRowGroup>
          {shown.map((h) => (
            <KitRow
              key={h.holder}
              size="sm"
              title={h.name}
              media={<KitAvatar face={shownFace(h.shown)} name={h.name} size="default" />}
              sub={[KIND_TEXT[h.kind], h.where].filter(Boolean).join(" · ")}
              lines={1}
              value={fromText(s, h)}
              badges={s.conflicts.includes(h.holder) ? [{ text: "各用各的", tone: "warning" }] : undefined}
              onOpen={() => setPick(h.holder)}
              attrs={{ "data-avatar-holder": h.holder }}
            />
          ))}
        </KitRowGroup>
        {!shown.length && <KitQuiet>还没有这一类对象。</KitQuiet>}
      </Group>

      <AvatarPickDialog holder={pick} onClose={() => setPick(null)} />
      <PackDialog s={s} pack={s.packs.find((p) => p.id === open) ?? null} onClose={() => setOpen(null)} />
      <ImportDialog mode={importing} onClose={() => setImporting(null)} onDone={(id) => (setImporting(null), id && setOpen(id))} />
    </div>
  );
}

/** 一个网关账号下几个 Agent 各设了不同的图 (迁移第 3 步记的冲突): 一键统一成账号那张; 账号还没图时选用哪个 Agent 的那张。 */
function Conflict({ s, acct }: { s: AvatarState; acct: AvatarHolder }) {
  const menu = useKitMenu("w-56");
  const [busy, setBusy] = useState(false);
  const row = s.holders.find((h) => h.holder === acct);
  const rows = conflictRows(s, acct);
  if (!rows.length) return null;
  const go = async (pick?: AvatarHolder) => {
    const plan = unifyPlan(s, acct, pick);
    setBusy(true);
    try {
      for (const p of plan) await avatarState.setRef(p.holder, p.ref, { quiet: true });
      kitToast.success(`${row?.name ?? "这个账号"} 和接它的 Agent 都用同一张了`);
    } catch (e) {
      kitToast.error(`没统一成: ${errText(e)}`, { retry: () => go(pick) });
    } finally {
      setBusy(false);
    }
  };
  const items = (): KitMenuItem[] => rows.map((r) => ({ label: `都用 ${r.name} 那张`, onSelect: () => void go(r.holder) }));
  return (
    <div data-avatar-conflict={acct}>
      <KitNotice
        tone="warning"
        title={`${row?.name ?? acct} 和接它的 ${rows.length} 个 Agent 头像不一样`}
        action={
          s.canEdit ? (
            row?.ref ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void go()}>
                统一成账号那张
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled={busy} onClick={menu.open(items)}>
                统一成…
              </Button>
            )
          ) : undefined
        }
      >
        <span className="flex items-center gap-1.5">
          {rows.map((r) => (
            <KitAvatar key={r.holder} face={shownFace(r.shown)} name={r.name} size="sm" />
          ))}
          <span className="text-xs">同一个 Hark 只该有一张; 统一后改一处处处变。</span>
        </span>
      </KitNotice>
      {menu.node}
    </div>
  );
}

// 截图用: 打开某一类的默认包下拉
function AutoOpen({ kind }: { kind: string }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const t = setTimeout(() => document.querySelector<HTMLElement>(`[data-menu-kind='${kind}'] [data-menu-row]`)?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })), 600);
    return () => clearTimeout(t);
  }, [kind]);
  return null;
}

// 头像包详情: 自己的包能改名, 加图, 删图 (在用的图删前确认, 那些对象回到默认), 删整个包; 内置与插件的包只读
function PackDialog({ s, pack, onClose }: { s: AvatarState; pack: AvatarPack | null; onClose: () => void }) {
  const add = useAddImages();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [drop, setDrop] = useState<string | null>(null);
  const [dropAll, setDropAll] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRenaming(false), [pack?.id]);
  if (!pack) return null;
  const mine = pack.source === "user" && s.canEdit;
  const more = async () => {
    const got = await add.pick();
    if (!got.length) return;
    setBusy(true);
    try {
      const ids = await upload(got);
      await avatarState.patchPack(pack.id, { items: [...pack.items, ...ids].slice(0, AVATAR_PACK_ITEMS_MAX) });
      kitToast.success(`加了 ${ids.length} 张`);
    } catch {
      // 状态层已退回并 toast 原因
    } finally {
      got.forEach((g) => URL.revokeObjectURL(g.preview));
      setBusy(false);
    }
  };
  const dropItem = (item: string) => avatarState.patchPack(pack.id, { items: pack.items.filter((x) => x !== item) });
  const rename = (v: string) => {
    setRenaming(false);
    const next = v.trim().slice(0, AVATAR_PACK_NAME_MAX);
    if (next && next !== pack.name) void avatarState.patchPack(pack.id, { name: next }).catch(() => undefined);
  };
  const who = drop ? usersOf(s, pack.id, drop).map((h) => h.name) : [];
  return (
    <KitOverlay
      open
      onClose={onClose}
      title={
        renaming ? (
          <form className="flex items-center gap-2" onSubmit={(e) => (e.preventDefault(), rename(name))}>
            <Input autoFocus value={name} maxLength={AVATAR_PACK_NAME_MAX} onChange={(e) => setName(e.target.value)} className="h-8 w-48" aria-label="包名" />
            <Button size="sm" type="submit">保存</Button>
          </form>
        ) : (
          <span className="flex items-center gap-2">
            头像包 · {pack.name}
            {mine && (
              <Button variant="ghost" size="icon" aria-label="改名" className="size-7" onClick={() => (setName(pack.name), setRenaming(true))}>
                <Pencil />
              </Button>
            )}
          </span>
        )
      }
      description={`${SOURCE_TEXT[pack.source]} · ${pack.items.length} 张${mine ? ` · ${FOR_TEXT[pack.for]}` : " · 只读"}`}
      size="lg"
      footer={
        <>
          {mine && (
            <Button variant="ghost" className="mr-auto text-destructive" onClick={() => setDropAll(true)}>
              删除这个包
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            完成
          </Button>
        </>
      }
      testId="avatar-pack"
    >
      <div className="flex flex-col gap-3">
        <div className="grid max-h-80 grid-cols-6 gap-3 overflow-y-auto pr-1" data-avatar-pack-grid={pack.id}>
          {pack.items.map((item, i) => {
            const n = usersOf(s, pack.id, item).length;
            return (
              <div key={item} className="group relative flex flex-col items-center gap-1" data-avatar-item={item}>
                <KitAvatar face={shownFace(itemShown(pack, item))} name={`${pack.name} ${i + 1}`} size="xl" />
                <span className="max-w-full truncate text-xs text-muted-foreground">#{i + 1}{n ? ` · ${n} 在用` : ""}</span>
                {mine && (
                  <Button variant="secondary" size="icon" aria-label="删掉这张" className="absolute right-1 top-0 size-6 opacity-0 focus-visible:opacity-100 group-hover:opacity-100" onClick={() => (n ? setDrop(item) : void dropItem(item).catch(() => undefined))}>
                    <Trash2 className="size-3" />
                  </Button>
                )}
              </div>
            );
          })}
          {mine && (
            <button type="button" disabled={busy} onClick={() => void more()} className="flex size-14 items-center justify-center self-start justify-self-center rounded-full border border-dashed border-border text-muted-foreground hover:bg-muted" aria-label="加图">
              <Plus className="size-4" />
            </button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{mine ? "点 + 选多张, 每张裁成正方形存一份; 删掉在用的图时那些对象回到默认。" : pack.source === "plugin" ? "插件提供的包随插件更新; 停用插件后用它的对象回到默认。" : "内置包随应用发布, 不能改; 想加自己的图请新建头像包。"}</p>
      </div>
      <KitConfirm
        open={drop !== null}
        onOpenChange={(o) => !o && setDrop(null)}
        title="删掉这张头像?"
        description={`${who.join("、")} 正在用它, 删掉后回到默认头像。`}
        action="删掉"
        danger
        onConfirm={async () => {
          if (drop) await dropItem(drop);
          setDrop(null);
        }}
      />
      <KitConfirm
        open={dropAll}
        onOpenChange={setDropAll}
        title={`删除头像包 "${pack.name}"?`}
        description={`${usedBy(s, pack.id)} 个对象正在用它, 删掉后回到默认头像; 不能恢复。`}
        action="删除"
        danger
        onConfirm={async () => {
          await avatarState.dropPack(pack.id);
          setDropAll(false);
          onClose();
        }}
      />
    </KitOverlay>
  );
}

// 新建 / 导入: 选几张图或一个 zip (浏览器里解包), 每张裁成正方形, 先看一眼再建包
function ImportDialog({ mode, onClose, onDone }: { mode: "new" | "zip" | null; onClose: () => void; onDone: (id: string | null) => void }) {
  const add = useAddImages();
  const zipInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [items, setItems] = useState<KitPicked[]>([]);
  const [forWho, setForWho] = useState<AvatarPackFor>("any");
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!mode) return;
    setName("");
    setItems([]);
    setForWho("any");
    if (mode === "zip") setTimeout(() => zipInput.current?.click(), 0);
  }, [mode]);
  const push = (got: KitPicked[]) => setItems((x) => [...x, ...got].slice(0, AVATAR_PACK_ITEMS_MAX));
  const fromZip = async (f: File | undefined) => {
    if (!f) return;
    if (!name.trim()) setName(f.name.replace(/\.zip$/i, "").slice(0, AVATAR_PACK_NAME_MAX));
    push(await add.zip(f));
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void fromZip([...e.dataTransfer.files].find((f) => /\.zip$/i.test(f.name) || f.type.includes("zip")));
  };
  const create = async () => {
    setBusy(true);
    try {
      const ids = await upload(items);
      const id = await avatarState.addPack({ name: name.trim(), for: forWho, items: ids });
      kitToast.success(`已建头像包「${name.trim()}」, ${ids.length} 张`);
      items.forEach((g) => URL.revokeObjectURL(g.preview));
      onDone(id);
    } catch (e) {
      kitToast.error(`没建成: ${errText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <KitOverlay
      open={!!mode}
      onClose={() => !busy && onClose()}
      title="新建头像包"
      description="选几张图或拖进一个 zip; 每张裁成正方形, 给接入 Agent 和云网关账号选"
      size="lg"
      action={{ label: busy ? "上传中…" : `建包${items.length ? ` (${items.length} 张)` : ""}`, disabled: busy || !items.length || !name.trim(), onClick: () => void create() }}
      testId="avatar-import"
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          名称
          <Input value={name} maxLength={AVATAR_PACK_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="比如 猫猫组" />
        </label>
        <div className="flex flex-col gap-1 text-sm">
          给谁用
          <KitSegment label="给谁用" value={forWho} onChange={setForWho} options={(["any", "agent", "gateway"] as const).map((v) => ({ value: v, label: FOR_TEXT[v] }))} />
        </div>
        <div
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          className={`flex min-h-24 flex-wrap items-start gap-3 rounded-lg border border-dashed p-3 ${over ? "border-primary bg-accent/40" : "border-border"}`}
          data-avatar-drop=""
        >
          {items.map((g, i) => (
            <KitAvatar key={g.preview} face={{ kind: "other", src: g.preview }} name={`第 ${i + 1} 张`} size="xl" />
          ))}
          <div className="flex flex-col gap-1">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void add.pick().then(push)}>
              <Upload /> 选图片
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => zipInput.current?.click()}>
              <FileArchive /> 选 zip
            </Button>
            <span className="text-xs text-muted-foreground">或把 zip 拖到这里</span>
          </div>
          <input ref={zipInput} type="file" accept=".zip,application/zip" hidden data-avatar-zip="" onChange={(e) => (void fromZip(e.target.files?.[0]), (e.target.value = ""))} />
        </div>
      </div>
    </KitOverlay>
  );
}
