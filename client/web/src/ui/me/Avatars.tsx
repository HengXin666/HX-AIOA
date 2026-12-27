import { Button } from "@hx/ui/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hx/ui/ui/select";
import { ImagePlus, Images, Plus, Sparkles, Trash2, UsersRound } from "lucide-react";
import { useState } from "react";
import { link, useLoc } from "../../app/router";
import { KitAlbum, KitAvatar, KitBlock, KitInlineEdit, KitNotice, KitRow, KitRowGroup, KitSegment, MASCOTS } from "../kit";
import { ANIME_AVATARS } from "../kit/avatar";

// 原型 (#29355, 只给 Heng_Xin 看图例, 不合入): 设置 → 头像。数据全是假的, 存储与解析见 issue 的统一模型。
// 路由: #/me/avatars 总览, #/me/avatars/pack/<包 id> 包详情, #/me/avatars/used 正在使用

type Source = "builtin" | "user" | "plugin";
type Pack = { id: string; title: string; source: Source; from?: string; items: string[] };
type Kind = "agent" | "cloud";

const MINE_A = [3, 9, 14, 20, 27, 33, 41, 48].map((i) => ANIME_AVATARS[i]!);
const MINE_B = [0, 2, 5, 7, 10, 11].map((i) => MASCOTS[i]!);
const PLUGIN = [50, 52, 55, 57, 59, 60, 44, 46, 38, 30].map((i) => ANIME_AVATARS[i]!);

const PACKS: Pack[] = [
  { id: "builtin:anime", title: "二次元", source: "builtin", items: ANIME_AVATARS },
  { id: "builtin:mascot", title: "看板娘", source: "builtin", items: MASCOTS },
  { id: "u:cats", title: "冬日主题", source: "user", items: MINE_A },
  { id: "u:lab", title: "白大褂研究所", source: "user", items: MINE_B },
  { id: "p:hengxin666.festival/newyear", title: "新年限定", source: "plugin", from: "节日皮肤插件", items: PLUGIN },
];
const SOURCE_TEXT: Record<Source, string> = { builtin: "内置", user: "我的", plugin: "插件" };
const KIND_TEXT: Record<Kind, { title: string; sub: string }> = {
  agent: { title: "接入的 Agent", sub: "本地 Agent 与云 Agent · 用户触发, 没指定头像时按种子从包里取一张" },
  cloud: { title: "云网关账号", sub: "云 Agent 网关里的账号, 没指定头像时按账号 id 从包里取一张" },
};

type Used = { name: string; kind: Kind; src: string; how: string; set: boolean };
const USED: Used[] = [
  { name: "Codex · 主机 hx-arch", kind: "agent", src: MINE_A[2]!, how: "指定 · 冬日主题 第 3 张", set: true },
  { name: "前端开发-头像管理策划", kind: "agent", src: ANIME_AVATARS[23]!, how: "默认规则 · 二次元 第 24 张 (按种子)", set: false },
  { name: "安全开发-小盾", kind: "agent", src: ANIME_AVATARS[7]!, how: "默认规则 · 二次元 第 8 张 (按种子)", set: false },
  { name: "Hark · 写作", kind: "cloud", src: MASCOTS[4]!, how: "指定 · 看板娘 第 5 张 (原本机选择, 已迁移)", set: true },
  { name: "Muse · 研究", kind: "cloud", src: MINE_B[1]!, how: "指定 · 白大褂研究所 第 2 张", set: true },
  { name: "Hark · 值班", kind: "cloud", src: MASCOTS[9]!, how: "默认规则 · 看板娘 第 10 张 (按账号 id)", set: false },
];

const face = (src: string) => ({ kind: "other" as const, src });

function Stack({ items }: { items: string[] }) {
  return (
    <span className="flex -space-x-2">
      {items.slice(0, 3).map((s, i) => (
        <span key={i} className="rounded-full ring-2 ring-background">
          <KitAvatar face={face(s)} name="" size="sm" />
        </span>
      ))}
    </span>
  );
}

export default function Avatars() {
  const seg = useLoc().path.slice(1);
  if (seg[0] === "pack") return <PackPage id={seg[1] ?? ""} />;
  return (
    <>
      <KitSegment
        label="头像"
        value={seg[0] === "used" ? "used" : "lib"}
        onChange={(v) => (location.hash = v === "used" ? link("me", "avatars", "used") : link("me", "avatars"))}
        options={[
          { value: "lib", label: "头像库" },
          { value: "used", label: `正在使用 ${USED.length}` },
        ]}
      />
      {seg[0] === "used" ? <UsedPage /> : <Library />}
    </>
  );
}

function Library() {
  const [rules, setRules] = useState<Record<Kind, string>>({ agent: "builtin:anime", cloud: "builtin:mascot" });
  return (
    <>
      <KitBlock title="默认头像" icon={<Sparkles />} hint="没给某个 Agent 或账号指定头像时, 从这里选的包里按种子取一张; 换包只改没指定的那些">
        <KitRowGroup>
          {(["agent", "cloud"] as Kind[]).map((k) => {
            const p = PACKS.find((x) => x.id === rules[k])!;
            return (
              <KitRow
                key={k}
                title={KIND_TEXT[k].title}
                sub={KIND_TEXT[k].sub}
                media={<Stack items={p.items} />}
                actions={
                  <Select value={rules[k]} onValueChange={(v) => setRules({ ...rules, [k]: v })}>
                    <SelectTrigger size="sm" className="w-44" aria-label={`${KIND_TEXT[k].title}的默认头像包`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PACKS.map((x) => (
                        <SelectItem key={x.id} value={x.id}>
                          {x.title} · {x.items.length} 张
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                }
              />
            );
          })}
        </KitRowGroup>
      </KitBlock>
      <KitBlock
        title="头像包"
        icon={<Images />}
        count={PACKS.length}
        hint="内置与插件提供的只读; 自己建的包可以传图, 改名, 删图, 整包设为默认"
        action={
          <Button size="sm" variant="outline">
            <Plus />
            新建头像包
          </Button>
        }
      >
        <KitRowGroup>
          {PACKS.map((p) => (
            <KitRow
              key={p.id}
              title={p.title}
              sub={`${SOURCE_TEXT[p.source]}${p.from ? ` · ${p.from}` : ""} · ${p.items.length} 张`}
              media={<Stack items={p.items} />}
              badges={[
                ...(p.source === "user" ? [] : [{ text: p.source === "builtin" ? "只读" : "插件", tone: "muted" as const }]),
                ...(rules.agent === p.id ? [{ text: "Agent 默认", tone: "primary" as const }] : []),
                ...(rules.cloud === p.id ? [{ text: "网关默认", tone: "primary" as const }] : []),
              ]}
              href={link("me", "avatars", "pack", p.id)}
            />
          ))}
        </KitRowGroup>
      </KitBlock>
      <KitNotice tone="primary" title="换某一个的头像">
        仍在它自己的头像上点 (群成员, 接入页, 资料卡): 可以上传, 也可以从这里的任何一个包里挑一张。
      </KitNotice>
    </>
  );
}

function PackPage({ id }: { id: string }) {
  const p = PACKS.find((x) => x.id === id) ?? PACKS[2]!;
  const mine = p.source === "user";
  const [title, setTitle] = useState(p.title);
  const tiles = p.items.map((src, i) => ({ key: `${i}`, src, alt: `${p.title} 第 ${i + 1} 张`, caption: `第 ${i + 1} 张` }));
  return (
    <>
      <div className="flex items-center gap-3">
        <Stack items={p.items} />
        <div className="min-w-0 flex-1">
          {mine ? <KitInlineEdit value={title} onSave={setTitle} label="包名" className="text-base font-medium" /> : <div className="text-base font-medium text-foreground">{p.title}</div>}
          <div className="text-xs text-muted-foreground">
            {SOURCE_TEXT[p.source]}
            {p.from ? ` · ${p.from}` : ""} · {p.items.length} 张 · <code>{p.id}</code>
          </div>
        </div>
        <Button size="sm" variant="outline">
          <UsersRound />
          设为默认
        </Button>
        {mine && (
          <Button size="sm" variant="ghost" aria-label="删除头像包">
            <Trash2 />
          </Button>
        )}
      </div>
      <KitBlock
        title="图片"
        icon={<Images />}
        count={p.items.length}
        hint={mine ? "上传时按头像裁成 1:1 (KitImagePicker), 点一张看大图, 大图里可删或换" : "只读: 内置包随版本发布, 插件包由插件更新"}
        action={
          mine && (
            <Button size="sm">
              <ImagePlus />
              上传图片
            </Button>
          )
        }
      >
        <KitAlbum cols={8} tiles={tiles} onOpen={() => undefined} />
      </KitBlock>
      {mine && (
        <KitNotice tone="muted" title="谁在用">
          3 个对象指定了这个包里的图; 删掉某张时, 它们回到默认规则。
        </KitNotice>
      )}
    </>
  );
}

function UsedPage() {
  const [kind, setKind] = useState<"all" | Kind>("all");
  const rows = USED.filter((u) => kind === "all" || u.kind === kind);
  return (
    <KitBlock title="正在使用" icon={<UsersRound />} count={rows.length} hint="每个 Agent 与网关账号现在画的是哪张, 来自指定还是默认规则; 两套一张表">
      <KitSegment
        label="类型"
        value={kind}
        onChange={setKind}
        options={[
          { value: "all", label: "全部" },
          { value: "agent", label: "接入的 Agent" },
          { value: "cloud", label: "云网关账号" },
        ]}
      />
      <KitRowGroup>
        {rows.map((u) => (
          <KitRow
            key={u.name}
            title={u.name}
            sub={`${u.kind === "agent" ? "Agent" : "云网关"} · ${u.how}`}
            media={<KitAvatar face={face(u.src)} name={u.name} size="default" />}
            badges={u.set ? [] : [{ text: "默认", tone: "primary" }]}
            actions={
              <Button size="sm" variant="ghost">
                更换
              </Button>
            }
          />
        ))}
      </KitRowGroup>
    </KitBlock>
  );
}
