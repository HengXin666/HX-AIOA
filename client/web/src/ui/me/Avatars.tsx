import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Check, FileArchive, ImagePlus, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { KitAvatar, KitAvatarStack, KitChips, KitConfirm, KitOverlay, KitQuiet, KitRow, KitRowGroup, KitSegment, kitToast, MASCOTS, useKitImagePicker, type Face } from "../kit";
import { MenuRow } from "../project/parts";
import { ANIME_AVATARS } from "../kit/avatar";
import { Group } from "./parts";

// 原型 (#2123 策划图例, 还没接后端): 设置 → 常用 → 头像。数据在这一页的内存里, 交互全能点:
// 新建 / 导入头像包, 给包加图删图改名, 每类对象没设头像时用哪个包, 给接入 Agent / 云网关账号换头像 (两套同一个窗口), 恢复默认。
// 统一模型 (协议 avatar.ts, 待建): AvatarRef = { photo } | { pack, item } | { seed }; AvatarPack = { id, name, source, items, for }
// 截图: /?mock=settings&hash=%23/me/avatars  &pick=<对象 id> 换头像  &pack=<包 id> 包详情  &import=1 导入  &menu=agent 默认包下拉  &empty=1 还没有自己的包  &theme=light

const params = new URLSearchParams(location.search);
const img = (name: string) => new URL(`./avatar-proto/${name}.webp`, import.meta.url).href;
const CATS = Array.from({ length: 8 }, (_, i) => img(`cat-${i + 1}`));
const PIXELS = Array.from({ length: 8 }, (_, i) => img(`pixel-${i + 1}`));
const CAT_NAMES = ["橘猫", "灰猫", "耳机黑猫", "蝴蝶结", "三花", "眼镜暹罗", "领结奶牛", "敲代码"];

type Source = "builtin" | "user" | "plugin";
type Pack = { id: string; name: string; source: Source; items: string[]; note: string; added?: string };
type Kind = "agent" | "gateway" | "sender";
// 谁的头像指向哪里: 包里的一张, 上传的一张, 或者 auto (没设, 按默认包按哈希分)
type Ref = { pack: string; item: number } | { photo: string } | { auto: true };
type Holder = { id: string; name: string; kind: Kind; where: string; seed: string; ref: Ref };

const SOURCE_TEXT: Record<Source, string> = { builtin: "内置", user: "我的", plugin: "插件" };
const KIND_TEXT: Record<Kind, string> = { agent: "接入 Agent", gateway: "云网关账号", sender: "系统发送者" };
const KIND_FULL: Record<Kind, string> = { agent: "接入 Agent (本地 / 用户触发 / 定时巡群)", gateway: "云网关账号 (Hark, Muse ...)", sender: "系统发送者" };
const GLYPH = "glyph";

const BUILTIN: Pack[] = [
  { id: "builtin.anime", name: "二次元", source: "builtin", items: ANIME_AVATARS, note: "随应用发布 · 接入 Agent 的默认" },
  { id: "builtin.mascot", name: "看板娘", source: "builtin", items: MASCOTS, note: "随应用发布 · 云网关账号的默认" },
];
const MINE: Pack = { id: "user.cats", name: "猫猫组", source: "user", items: CATS, note: "", added: "12-26" };
const PLUGIN: Pack = { id: "hengxin666.kit.pixel", name: "像素风", source: "plugin", items: PIXELS, note: "插件 hengxin666.kit 提供 · 停用插件后回到默认" };

const HOLDERS: Holder[] = [
  { id: "t1", name: "前端开发-小像", kind: "agent", where: "需求开发总群", seed: "ctx_3a30.mjz1", ref: { auto: true } },
  { id: "t2", name: "Claude Code", kind: "agent", where: "HX-AIOA · 开发组", seed: "ctx_77b1.mk02", ref: { pack: "user.cats", item: 2 } },
  { id: "t3", name: "Codex 巡检", kind: "agent", where: "定时巡群 · 测试组", seed: "poll.9k2", ref: { pack: "hengxin666.kit.pixel", item: 0 } },
  { id: "g1", name: "Hark · 主号", kind: "gateway", where: "hark · 3 个群在用", seed: "acct-hark-01", ref: { auto: true } },
  { id: "g2", name: "Muse · 研究", kind: "gateway", where: "muse · 1 个群在用", seed: "acct-muse-07", ref: { pack: "user.cats", item: 4 } },
  { id: "g3", name: "Hark · 备用", kind: "gateway", where: "hark · 没在群里", seed: "acct-hark-02", ref: { pack: "builtin.mascot", item: 8 } },
  { id: "s1", name: "GitHub 通知", kind: "sender", where: "12 个群", seed: "sys.github", ref: { auto: true } },
];

const fnv = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

export default function Avatars() {
  const [packs, setPacks] = useState<Pack[]>(() => [...BUILTIN, ...(params.has("empty") ? [] : [MINE]), PLUGIN]);
  const [holders, setHolders] = useState<Holder[]>(HOLDERS);
  const [defaults, setDefaults] = useState<Record<Kind, string>>({ agent: "builtin.anime", gateway: "builtin.mascot", sender: GLYPH });
  const [kind, setKind] = useState<Kind | null>(null);
  const [pick, setPick] = useState<string | null>(params.get("pick"));
  const [open, setOpen] = useState<string | null>(params.get("pack"));
  const [importing, setImporting] = useState(params.has("import"));

  const packOf = (id: string) => packs.find((p) => p.id === id);
  // 画法 (= 切点 avatar.resolve 的 core): 上传的图 > 包里那张 > 默认包按种子哈希 > 来源图形
  const look = (h: Holder): { face: Face; text: string } => {
    if ("photo" in h.ref) return { face: { kind: "other", src: h.ref.photo }, text: "上传的图" };
    if ("pack" in h.ref) {
      const p = packOf(h.ref.pack);
      if (p && p.items[h.ref.item]) return { face: { kind: "other", src: p.items[h.ref.item] }, text: `${p.name} #${h.ref.item + 1}` };
    }
    const d = packOf(defaults[h.kind]);
    if (!d) return { face: { kind: "system", glyph: "github" }, text: "来源图形 · 默认" };
    const i = fnv(h.seed) % d.items.length;
    return { face: { kind: "other", src: d.items[i] }, text: `${d.name} #${i + 1} · 默认` };
  };
  const usedBy = (pid: string) => holders.filter((h) => ("pack" in h.ref && h.ref.pack === pid) || (!("pack" in h.ref) && !("photo" in h.ref) && defaults[h.kind] === pid)).length;
  const setRef = (id: string, ref: Ref) => setHolders((hs) => hs.map((h) => (h.id === id ? { ...h, ref } : h)));
  const savePack = (p: Pack) => setPacks((ps) => (ps.some((x) => x.id === p.id) ? ps.map((x) => (x.id === p.id ? p : x)) : [...ps.slice(0, -1), p, ps[ps.length - 1]!]));
  const dropItem = (pid: string, item: number) => {
    setPacks((ps) => ps.map((p) => (p.id === pid ? { ...p, items: p.items.filter((_, i) => i !== item) } : p)));
    // 删掉在用的图: 那些对象回到默认; 后面的序号往前挪
    setHolders((hs) => hs.map((h) => ("pack" in h.ref && h.ref.pack === pid ? (h.ref.item === item ? { ...h, ref: { auto: true } } : h.ref.item > item ? { ...h, ref: { pack: pid, item: h.ref.item - 1 } } : h) : h)));
  };

  const mine = packs.filter((p) => p.source === "user");
  const shown = holders.filter((h) => !kind || h.kind === kind);
  const choices = (k: Kind) => [
    ...packs.filter((p) => p.source !== "user" || p.items.length).map((p) => ({ value: p.id, label: `${p.name} · 按${k === "gateway" ? "账号 id" : "种子"}`, hint: `${SOURCE_TEXT[p.source]} · ${p.items.length} 张` })),
    ...(k === "sender" ? [{ value: GLYPH, label: "来源图形", hint: "GitHub, 邮件这类按来源画图形" }] : []),
  ];
  const menuOpen = params.get("menu");

  return (
    <>
      <Group title="头像包">
        <p className="text-xs text-muted-foreground">接入 Agent 与云网关账号从同一组头像包里选。自己传一组图就是一个新包, 插件也能加包。</p>
        <KitRowGroup>
          {packs.map((p) => (
            <KitRow
              key={p.id}
              title={p.name}
              media={<KitAvatarStack people={p.items.slice(0, 4).map((src, i) => ({ face: { kind: "other", src }, name: `${p.name} ${i + 1}` }))} max={4} size="default" />}
              sub={p.source === "user" ? `上传于 ${p.added} · 只有你和你的子号能用` : p.note}
              lines={1}
              value={`${p.items.length} 张 · ${usedBy(p.id)} 个在用`}
              badges={[{ text: SOURCE_TEXT[p.source], tone: p.source === "user" ? "info" : p.source === "plugin" ? "warning" : undefined }]}
              onOpen={() => setOpen(p.id)}
            />
          ))}
        </KitRowGroup>
        {!mine.length && <KitQuiet>还没有自己的头像包。传一组图 (或一个 zip) 就能给 Agent 和网关账号用上。</KitQuiet>}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
            <Plus /> 新建头像包
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setImporting(true)}>
            <FileArchive /> 导入 zip
          </Button>
        </div>
      </Group>

      <Group title="没设头像时">
        <p className="text-xs text-muted-foreground">没单独换过的对象按 id 固定分到这个包里的一张, 换了包所有人跟着换, 单独换过的不动。</p>
        <KitRowGroup>
          {(Object.keys(KIND_FULL) as Kind[]).map((k) => (
            <div key={k} data-menu-kind={k}>
              <MenuRow title={KIND_FULL[k]} value={defaults[k]} choices={choices(k)} onPick={(v) => (setDefaults((d) => ({ ...d, [k]: v })), kitToast.success(`${KIND_TEXT[k]} 没设头像时改用 ${packOf(v)?.name ?? "来源图形"}`))} />
            </div>
          ))}
        </KitRowGroup>
        {menuOpen && <AutoOpen kind={menuOpen} />}
      </Group>

      <Group title="谁在用">
        <KitChips
          label="来源"
          all="全部"
          allCount={holders.length}
          value={kind}
          onChange={setKind}
          options={(Object.keys(KIND_TEXT) as Kind[]).map((k) => ({ value: k, label: KIND_TEXT[k], count: holders.filter((h) => h.kind === k).length }))}
        />
        <KitRowGroup>
          {shown.map((h) => {
            const l = look(h);
            return <KitRow key={h.id} size="sm" title={h.name} media={<KitAvatar face={l.face} name={h.name} size="default" />} sub={`${KIND_TEXT[h.kind]} · ${h.where}`} lines={1} value={l.text} onOpen={() => setPick(h.id)} />;
          })}
        </KitRowGroup>
      </Group>

      <PickDialog
        who={holders.find((h) => h.id === pick) ?? null}
        packs={packs}
        look={look}
        onClose={() => setPick(null)}
        onSave={(id, ref, keep) => {
          setRef(id, ref);
          if (keep && "photo" in ref) {
            const p = mine[0] ?? { id: "user.mine", name: "我的上传", source: "user" as const, items: [], note: "", added: "今天" };
            savePack({ ...p, items: [...p.items, ref.photo] });
          }
          setPick(null);
          kitToast.success("头像已换, 群里, @ 候选和右栏一起更新");
        }}
      />
      <PackDialog pack={packs.find((p) => p.id === open) ?? null} used={(i) => holders.filter((h) => "pack" in h.ref && h.ref.pack === open && h.ref.item === i).map((h) => h.name)} onClose={() => setOpen(null)} onSave={savePack} onDrop={dropItem} />
      <ImportDialog open={importing} onClose={() => setImporting(false)} onDone={(p) => (savePack(p), setImporting(false), kitToast.success(`已建头像包「${p.name}」, ${p.items.length} 张`))} />
    </>
  );
}

// 截图用: 打开某一类的默认包下拉
function AutoOpen({ kind }: { kind: string }) {
  const done = useRef(false);
  if (!done.current) {
    done.current = true;
    setTimeout(() => document.querySelector<HTMLElement>(`[data-menu-kind='${kind}'] [data-menu-row]`)?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" })), 600);
  }
  return null;
}

// 换头像: 接入 Agent 与云网关账号同一个窗口 (群资料右键 改名与头像, 接哪个账号 右键 更换头像, 这里点一行都开它)
function PickDialog({ who, packs, look, onClose, onSave }: { who: Holder | null; packs: Pack[]; look: (h: Holder) => { face: Face; text: string }; onClose: () => void; onSave: (id: string, ref: Ref, keep: boolean) => void }) {
  const picker = useKitImagePicker();
  const start = who && "pack" in who.ref ? who.ref.pack : (packs.find((p) => p.source === "user")?.id ?? packs[0]!.id);
  const [tab, setTab] = useState<string>(start);
  const [sel, setSel] = useState<Ref | null>(who && "pack" in who.ref ? who.ref : null);
  const [keep, setKeep] = useState(true);
  const [seen, setSeen] = useState<string | null>(null);
  if (who && seen !== who.id) {
    setSeen(who.id);
    setTab(start);
    setSel("pack" in who.ref ? who.ref : null);
  }
  const p = packs.find((x) => x.id === tab) ?? packs[0]!;
  const now = who ? look(who) : null;
  const preview: Face | null = sel ? ("photo" in sel ? { kind: "other", src: sel.photo } : "pack" in sel ? { kind: "other", src: packs.find((x) => x.id === sel.pack)?.items[sel.item] } : null) : null;
  const upload = async () => {
    const [one] = await picker.pick({ crop: "avatar" }).catch(() => []);
    if (one) setSel({ photo: one.preview });
  };
  return (
    <KitOverlay open={!!who} onClose={onClose} title={`换头像 · ${who?.name ?? ""}`} description={who ? `${KIND_TEXT[who.kind]} · 现在是 ${now?.text}` : undefined} size="lg" action={{ label: "用这张", disabled: !sel, onClick: () => who && sel && onSave(who.id, sel, keep) }}>
      {who && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3 rounded-lg bg-muted/50 p-2">
            <KitAvatar face={now!.face} name={who.name} size="lg" />
            <span className="text-muted-foreground">→</span>
            {preview ? <KitAvatar face={preview} name={who.name} size="lg" /> : <span className="text-xs text-muted-foreground">点一张或上传</span>}
            <span className="ml-auto text-xs text-muted-foreground">改了所有群一起换, 别的设备经同步跟上</span>
          </div>
          <KitSegment label="头像包" value={tab} onChange={setTab} options={packs.map((x) => ({ value: x.id, label: x.name, count: x.items.length }))} />
          <div className="grid max-h-72 grid-cols-8 gap-2 overflow-y-auto pr-1">
            {p.items.map((src, i) => {
              const on = !!sel && "pack" in sel && sel.pack === p.id && sel.item === i;
              return (
                <button key={src + i} type="button" aria-pressed={on} onClick={() => setSel({ pack: p.id, item: i })} className={`relative grid place-items-center rounded-lg p-1.5 hover:bg-muted ${on ? "bg-accent ring-2 ring-primary" : ""}`}>
                  <KitAvatar face={{ kind: "other", src }} name={`${p.name} ${i + 1}`} size="lg" />
                  {on && <Check className="absolute right-0.5 top-0.5 size-3.5 rounded-full bg-primary p-0.5 text-primary-foreground" />}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Button variant="outline" size="sm" onClick={() => void upload()}>
              <ImagePlus /> 上传一张
            </Button>
            {sel && "photo" in sel && (
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> 顺手存进 "我的" 包
              </label>
            )}
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onSave(who.id, { auto: true }, false)}>
              恢复默认
            </Button>
          </div>
        </div>
      )}
    </KitOverlay>
  );
}

// 头像包详情: 自己的包能改名, 加图, 删图 (在用的图删前确认, 那些对象回到默认); 内置与插件的包只读
function PackDialog({ pack, used, onClose, onSave, onDrop }: { pack: Pack | null; used: (i: number) => string[]; onClose: () => void; onSave: (p: Pack) => void; onDrop: (pid: string, i: number) => void }) {
  const picker = useKitImagePicker();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [drop, setDrop] = useState<number | null>(null);
  if (!pack) return null;
  const mine = pack.source === "user";
  const add = async () => {
    const got = await picker.pick({ crop: "avatar", multiple: true }).catch(() => []);
    if (got.length) onSave({ ...pack, items: [...pack.items, ...got.map((g) => g.preview)] });
  };
  const holders = drop === null ? [] : used(drop);
  return (
    <KitOverlay
      open
      onClose={onClose}
      title={
        renaming ? (
          <form className="flex items-center gap-2" onSubmit={(e) => (e.preventDefault(), onSave({ ...pack, name: name.trim() || pack.name }), setRenaming(false))}>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="h-8 w-48" />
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
      description={`${SOURCE_TEXT[pack.source]} · ${pack.items.length} 张${mine ? "" : " · 只读"}`}
      size="lg"
      footer={
        <Button variant="outline" onClick={onClose}>
          完成
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid max-h-80 grid-cols-6 gap-3 overflow-y-auto pr-1">
          {pack.items.map((src, i) => {
            const who = used(i);
            return (
              <div key={src + i} className="group relative flex flex-col items-center gap-1">
                <KitAvatar face={{ kind: "other", src }} name={`${pack.name} ${i + 1}`} size="xl" />
                <span className="max-w-full truncate text-xs text-muted-foreground">{pack.id === "user.cats" && CAT_NAMES[i] ? CAT_NAMES[i] : `#${i + 1}`}{who.length ? ` · ${who.length} 在用` : ""}</span>
                {mine && (
                  <Button variant="secondary" size="icon" aria-label="删掉这张" className="absolute right-1 top-0 size-6 opacity-0 group-hover:opacity-100" onClick={() => (who.length ? setDrop(i) : onDrop(pack.id, i))}>
                    <Trash2 className="size-3" />
                  </Button>
                )}
              </div>
            );
          })}
          {mine && (
            <button type="button" onClick={() => void add()} className="flex size-14 items-center justify-center self-start justify-self-center rounded-full border border-dashed border-border text-muted-foreground hover:bg-muted" aria-label="加图">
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
        description={`${holders.join("、")} 正在用它, 删掉后回到默认头像。`}
        action="删掉"
        danger
        onConfirm={() => (drop !== null && onDrop(pack.id, drop), setDrop(null))}
      />
    </KitOverlay>
  );
}

// 新建 / 导入: 选多张图或一个 zip, 先看一眼再建包
function ImportDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (p: Pack) => void }) {
  const picker = useKitImagePicker();
  const demo = params.has("import");
  const [name, setName] = useState(demo ? "猫猫组 2" : "");
  const [items, setItems] = useState<string[]>(demo ? CATS.slice(0, 6) : []);
  const [forWho, setForWho] = useState<"any" | "agent" | "gateway">("any");
  const id = useMemo(() => `user.${Date.now().toString(36)}`, [open]);
  const add = async () => {
    const got = await picker.pick({ crop: "avatar", multiple: true }).catch(() => []);
    setItems((x) => [...x, ...got.map((g) => g.preview)]);
  };
  return (
    <KitOverlay open={open} onClose={onClose} title="新建头像包" description="选几张图或拖进一个 zip; 每张裁成正方形, 给接入 Agent 和云网关账号选" size="lg" action={{ label: `建包${items.length ? ` (${items.length} 张)` : ""}`, disabled: !items.length || !name.trim(), onClick: () => onDone({ id, name: name.trim(), source: "user", items, note: "", added: "今天" }) }}>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm">
          名称
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="比如 猫猫组" />
        </label>
        <div className="flex flex-col gap-1 text-sm">
          给谁用
          <KitSegment label="给谁用" value={forWho} onChange={setForWho} options={[{ value: "any", label: "都能用" }, { value: "agent", label: "只给接入 Agent" }, { value: "gateway", label: "只给云网关账号" }]} />
        </div>
        <div className="flex min-h-24 flex-wrap items-start gap-3 rounded-lg border border-dashed border-border p-3">
          {items.map((src, i) => (
            <KitAvatar key={src + i} face={{ kind: "other", src }} name={`第 ${i + 1} 张`} size="xl" />
          ))}
          <div className="flex flex-col gap-1">
            <Button variant="outline" size="sm" onClick={() => void add()}>
              <Upload /> 选图片
            </Button>
            <span className="text-xs text-muted-foreground">或把 zip 拖到这里</span>
          </div>
        </div>
      </div>
    </KitOverlay>
  );
}
