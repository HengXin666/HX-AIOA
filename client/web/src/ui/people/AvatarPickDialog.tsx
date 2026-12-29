import { type AvatarHolder, type AvatarPack, type AvatarRef, type AvatarShown } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Check, ImagePlus, Undo2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { putAvatar } from "../../core/account";
import { avatarState, useAvatarState, useHolderRow } from "../../core/avatar-state";
import { fromText, itemShown, kindOfHolder, KIND_TEXT } from "../../core/avatar-state-model";
import { KitAvatar, KitNotice, KitOverlay, KitSegment, kitToast, useKitImagePicker, type Face, type KitPicked } from "../kit";

// 换头像窗口 (#2123): 接入 Agent, 云网关账号, 定时巡群与系统发送者同一个件 (一个对象一个入口):
// 设置 → 头像 点 谁在用 的一行, 群资料 群里的 Agent 行右键 改名与头像, 接哪个账号 行右键 更换头像, 云 Agent 账号菜单 / 信息栏头像, 都打开它。
// 从头像包里点一张或上传一张, 用这张 = PUT avatar-state/ref; 恢复默认 = ref 为 null (接了网关账号的回到跟账号)。画什么只认服务端下发的 shown。

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const MINE_NAME = "我的上传";

type Pick = { ref: AvatarRef & { pack: string; item: string }; shown: AvatarShown } | { upload: KitPicked };

export const shownFace = (shown: AvatarShown | undefined): Face => ({ kind: "other", ...(shown ? { shown } : {}) });

export function AvatarPickDialog({ holder, name, rename, onClose }: { holder: AvatarHolder | null; name?: string; rename?: ReactNode; onClose: () => void }) {
  const s = useAvatarState();
  const row = useHolderRow(holder);
  const picker = useKitImagePicker();
  const packs = (s?.packs ?? []).filter((p) => p.items.length);
  const start = row?.ref && "pack" in row.ref ? row.ref.pack : (row?.from.pack ?? packs.find((p) => p.source === "user")?.id ?? packs[0]?.id ?? "");
  const [tab, setTab] = useState(start);
  const [sel, setSel] = useState<Pick | null>(null);
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  // 换了对象 (或读到 state) 时回到它现在用的那个包
  useEffect(() => {
    setTab(start);
    setSel(null);
  }, [holder, !!s]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => void (sel && "upload" in sel && URL.revokeObjectURL(sel.upload.preview)), [sel]);

  const who = row?.name ?? name ?? "";
  const kind = holder ? kindOfHolder(holder) : "agent";
  const canEdit = s?.canEdit ?? false;
  const up = row?.follows ? s?.holders.find((h) => h.holder === row.follows) : undefined;
  const p = packs.find((x) => x.id === tab) ?? packs[0];
  const now: Face = shownFace(row?.shown);
  const preview: Face | null = !sel ? null : "upload" in sel ? { kind: "other", src: sel.upload.preview } : shownFace(sel.shown);
  const followers = holder && kind === "gateway" ? (s?.holders.filter((h) => h.follows === holder && !h.ref).length ?? 0) : 0;

  const run = async (task: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await task();
      kitToast.success(ok);
      onClose();
    } catch (e) {
      kitToast.error(`没换成: ${errText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  // 上传的图: 先 PUT /avatars 换 id (同 saveFace 的上传); 勾了 "存进我的包" 就放进第一个自己的包 (没有就建一个), 指向包里那张
  const useIt = () =>
    holder &&
    sel &&
    run(async () => {
      if (!("upload" in sel)) return avatarState.setRef(holder, sel.ref, { quiet: true });
      const id = await putAvatar(sel.upload.blob);
      if (!keep) return avatarState.setRef(holder, { photo: id }, { quiet: true });
      const mine = s?.packs.find((x) => x.source === "user");
      const pack = mine ? (await avatarState.patchPack(mine.id, { items: [...mine.items, id] }), mine.id) : await avatarState.addPack({ name: MINE_NAME, for: "any", items: [id] });
      return avatarState.setRef(holder, pack ? { pack, item: id } : { photo: id }, { quiet: true });
    }, "头像已换, 群里, @ 候选和右栏一起更新");
  const upload = async () => {
    const [one] = await picker.pick({ crop: "avatar" }).catch((e: unknown) => (kitToast.error(`没选成: ${errText(e)}`), []));
    if (one) setSel({ upload: one });
  };
  const onRef = (pk: AvatarPack, item: string) => setSel({ ref: { pack: pk.id, item }, shown: itemShown(pk, item) });
  const isOn = (pk: AvatarPack, item: string) => !!sel && "ref" in sel ? sel.ref.pack === pk.id && sel.ref.item === item : !sel && !!row?.ref && "pack" in row.ref && row.ref.pack === pk.id && row.ref.item === item;

  return (
    <KitOverlay
      open={!!holder}
      onClose={() => !busy && onClose()}
      title={`换头像 · ${who}`}
      description={row && s ? `${KIND_TEXT[kind]} · 现在是 ${fromText(s, row)}` : KIND_TEXT[kind]}
      size="lg"
      action={canEdit ? { label: busy ? "保存中…" : "用这张", disabled: !sel || busy, onClick: () => void useIt() } : undefined}
      footer={canEdit ? undefined : <Button variant="outline" onClick={onClose}>知道了</Button>}
      testId="avatar-pick"
    >
      {holder && (
        <div className="flex flex-col gap-3" data-avatar-pick={holder}>
          {rename}
          <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-2">
            <KitAvatar face={now} name={who} size="lg" />
            <span className="text-muted-foreground">→</span>
            {preview ? <KitAvatar face={preview} name={who} size="lg" /> : <span className="text-xs text-muted-foreground">点一张或上传</span>}
            <span className="ml-auto text-right text-xs text-muted-foreground">
              {kind === "gateway" ? `接这个账号的 Agent${followers ? ` (${followers} 个)` : ""} 一起换, 别的设备经同步跟上` : "改了所有群一起换, 别的设备经同步跟上"}
            </span>
          </div>
          {up && (
            <KitNotice tone="primary">
              {row?.ref ? `接的是网关账号 ${up.name}, 在这里单独换过, 账号换头像时它不跟。` : `跟着网关账号 ${up.name} 的头像; 在这里换只改它自己。`}
            </KitNotice>
          )}
          {!canEdit && <KitNotice tone="primary">只有主人能换头像, 这里只能看。</KitNotice>}
          {packs.length > 0 && p && (
            <>
              <KitSegment label="头像包" value={p.id} onChange={setTab} options={packs.map((x) => ({ value: x.id, label: x.name, count: x.items.length }))} />
              <div className="grid max-h-72 grid-cols-8 gap-2 overflow-y-auto pr-1" data-avatar-pick-grid={p.id}>
                {p.items.map((item, i) => {
                  const on = isOn(p, item);
                  return (
                    <Button key={item} variant="ghost" aria-pressed={on} aria-label={`${p.name} #${i + 1}`} disabled={!canEdit} onClick={() => onRef(p, item)} className={`relative grid h-auto place-items-center rounded-lg p-1.5 disabled:cursor-default disabled:opacity-100 ${on ? "bg-accent ring-2 ring-primary" : ""}`}>
                      <KitAvatar face={shownFace(itemShown(p, item))} name={`${p.name} ${i + 1}`} size="lg" />
                      {on && <Check className="absolute right-0.5 top-0.5 size-3.5 rounded-full bg-primary p-0.5 text-primary-foreground" />}
                    </Button>
                  );
                })}
              </div>
            </>
          )}
          {canEdit && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void upload()}>
                <ImagePlus /> 上传一张
              </Button>
              {sel && "upload" in sel && (
                <label className="flex items-center gap-1.5">
                  <Checkbox checked={keep} onCheckedChange={(c) => setKeep(c === true)} /> 顺手存进 "{s?.packs.find((x) => x.source === "user")?.name ?? MINE_NAME}" 包
                </label>
              )}
              {(row?.ref || !row) && (
                <Button variant="ghost" size="sm" className="ml-auto" disabled={busy} onClick={() => void run(() => avatarState.setRef(holder, null, { quiet: true }), up ? `回到跟 ${up.name}` : "已恢复默认头像")}>
                  <Undo2 /> {up ? "回到跟账号" : "恢复默认"}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </KitOverlay>
  );
}
