import { Button } from "@hx/ui/ui/button";
import { Film, ImagePlus, Plus, Upload } from "lucide-react";
import { useState } from "react";
import { KitAvatar, KitAvatarStack, KitChips, KitOverlay, KitRow, KitRowGroup, KitSegment, MASCOTS, type Face } from "../kit";
import { Group } from "./parts";

// 原型 (#2123 策划图例, 未接后端): 设置 → 常用 → 头像。数据全是假的, 只为看排法。
// 统一模型: 头像 = AvatarRef { pack, item } | { photo } | { seed }; 头像包 = AvatarPack { id, name, source: builtin | user | plugin, items[], for[] }

const params = new URLSearchParams(location.search);
type Pack = { id: string; name: string; source: "内置" | "我的" | "插件"; count: number; used: number; preview: Face[]; note: string; motion?: boolean };
const anime = (s: string): Face => ({ kind: "agent", brand: false, seed: s });
const mascot = (i: number): Face => ({ kind: "other", src: MASCOTS[i] });
const mine = (i: number): Face => ({ kind: "agent", brand: false, photo: `pack-cat-${i}` });
// #2129 动图图例: &gif=all 处处在动 (默认), &gif=still 列表只画第一帧, 换头像窗口 / 包详情 / 大头像才动
const STILL = params.get("gif") === "still";
const gif = (i: number, play = !STILL): Face => ({ kind: "other", src: `/mock-gif/gif-${(i % 6) + 1}.${play ? "gif" : "png"}` });
const FRAMES = 16;

const PACKS: Pack[] = [
  { id: "builtin.anime", name: "二次元", source: "内置", count: 61, used: 14, preview: ["a1", "b7", "c3", "d9"].map(anime), note: "接入 Agent 没设头像时按种子分一张" },
  { id: "builtin.mascot", name: "看板娘", source: "内置", count: 12, used: 7, preview: [0, 3, 6, 9].map(mascot), note: "云网关账号没设头像时按账号 id 分一张" },
  { id: "user.gif", name: "我的动图", source: "我的", count: 6, used: 2, preview: [0, 1, 2, 3].map((i) => gif(i)), note: "GIF 保留动画 · 256 方形 · 每张不超过 1 MB", motion: true },
  { id: "user.cats", name: "猫猫组", source: "我的", count: 8, used: 3, preview: [1, 2, 3, 4].map(mine), note: "上传于 12-26 · 只有你和你的子号能用" },
  { id: "hengxin666.kit.pixel", name: "像素风", source: "插件", count: 24, used: 0, preview: [5, 6, 7, 8].map(mine), note: "插件 hengxin666.kit 提供 · 停用插件后回到默认" },
];

type Holder = { id: string; name: string; kind: "agent" | "gateway" | "sender"; where: string; face: Face; from: string; motion?: boolean };
const HOLDERS: Holder[] = [
  { id: "t1", name: "前端开发-小像", kind: "agent", where: "接入 Agent · 需求开发总群", face: anime("ctx_3a30.mjz1"), from: "二次元 #23 · 自动" },
  { id: "t4", name: "前端开发-头像2", kind: "agent", where: "接入 Agent · 需求开发总群", face: gif(3), from: "我的动图 #4", motion: true },
  { id: "t2", name: "Claude Code", kind: "agent", where: "接入 Agent · HX-AIOA 开发组", face: mine(2), from: "猫猫组 #2" },
  { id: "t3", name: "Codex 巡检", kind: "agent", where: "定时巡群 · 测试组", face: anime("poll.9k2"), from: "二次元 #48 · 自动" },
  { id: "g1", name: "Hark · 主号", kind: "gateway", where: "云网关账号 · hark", face: mascot(4), from: "看板娘 #5 · 自动" },
  { id: "g3", name: "Hark · 演示", kind: "gateway", where: "云网关账号 · hark", face: gif(0), from: "我的动图 #1", motion: true },
  { id: "g2", name: "Muse · 研究", kind: "gateway", where: "云网关账号 · muse", face: mine(7), from: "上传的图" },
  { id: "s1", name: "GitHub 通知", kind: "sender", where: "系统发送者", face: { kind: "system", glyph: "github" }, from: "来源图形" },
];
const KIND_TEXT = { agent: "接入 Agent", gateway: "云网关账号", sender: "系统发送者" } as const;
type Kind = keyof typeof KIND_TEXT;

const DEFAULTS = [
  { who: "接入 Agent (本地 / 用户触发 / 定时巡群)", value: "二次元 · 按种子" },
  { who: "云网关账号 (Hark, Muse ...)", value: "看板娘 · 按账号 id" },
  { who: "系统发送者", value: "来源图形" },
];

export default function Avatars() {
  const [kind, setKind] = useState<Kind | null>(null);
  const [pick, setPick] = useState<Holder | null>(params.get("pick") ? (params.get("gif") ? HOLDERS.find((h) => h.motion)! : HOLDERS[0]!) : null);
  const [pack, setPack] = useState<Pack | null>(params.get("pack") ? (params.get("gif") ? PACKS.find((p) => p.motion)! : PACKS[3]!) : null);
  const shown = HOLDERS.filter((h) => !kind || h.kind === kind);
  return (
    <>
      <Group title="头像包">
        <p className="text-xs text-muted-foreground">Agent 与云网关账号从同一组头像包里选; 自己上传一组图就是一个新包, 插件也能加包。</p>
        <KitRowGroup>
          {PACKS.map((p) => (
            <KitRow
              key={p.id}
              title={p.name}
              media={<KitAvatarStack people={p.preview.map((f, i) => ({ face: f, name: `${p.name} ${i + 1}` }))} max={4} size="default" />}
              sub={p.note}
              lines={1}
              value={`${p.count} 张 · ${p.used} 个在用`}
              badges={[{ text: p.source, tone: p.source === "我的" ? "info" : p.source === "插件" ? "warning" : undefined }, ...(p.motion ? [{ text: "动图" }] : [])]}
              onOpen={() => setPack(p)}
            />
          ))}
        </KitRowGroup>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setPack(PACKS[3]!)}>
            <Plus /> 新建头像包
          </Button>
          <Button variant="ghost" size="sm">
            <Upload /> 导入 zip
          </Button>
        </div>
      </Group>
      <Group title="没设头像时">
        <KitRowGroup>
          {DEFAULTS.map((d) => (
            <KitRow key={d.who} size="sm" title={d.who} value={d.value} menu={<span />} />
          ))}
        </KitRowGroup>
      </Group>
      <Group title="谁在用">
        <KitChips
          label="来源"
          all="全部"
          allCount={HOLDERS.length}
          value={kind}
          onChange={setKind}
          options={(Object.keys(KIND_TEXT) as Kind[]).map((k) => ({ value: k, label: KIND_TEXT[k], count: HOLDERS.filter((h) => h.kind === k).length }))}
        />
        <KitRowGroup>
          {shown.map((h) => (
            <KitRow key={h.id} size="sm" title={h.name} media={<KitAvatar face={h.face} name={h.name} size="default" />} sub={h.where} lines={1} value={h.from} badges={h.motion ? [{ text: "动图" }] : undefined} onOpen={() => setPick(h)} />
          ))}
        </KitRowGroup>
      </Group>
      <PickDialog who={pick} onClose={() => setPick(null)} />
      <PackDialog pack={pack} onClose={() => setPack(null)} />
    </>
  );
}

// 换头像: 两套对象 (接入 Agent, 云网关账号) 同一个窗口, 先选包再点一张; 上传的图也能顺手存成包
function PickDialog({ who, onClose }: { who: Holder | null; onClose: () => void }) {
  const [tab, setTab] = useState(params.get("gif") && params.get("pick") ? "user.gif" : "builtin.anime");
  const p = PACKS.find((x) => x.id === tab)!;
  // 换头像窗口里动图一直在动 (选的时候要看得出动作), 只有列表按 &gif=still 画第一帧
  const faces = Array.from({ length: Math.min(p.count, 24) }, (_, i) => (p.id === "builtin.anime" ? anime(`s${i * 7}`) : p.id === "builtin.mascot" ? mascot(i % 12) : p.motion ? gif(i, true) : mine(i)));
  return (
    <KitOverlay open={!!who} onClose={onClose} title={`换头像 · ${who?.name ?? ""}`} description={who ? `${KIND_TEXT[who.kind]} · 现在是 ${who.from}` : undefined} size="lg" action={{ label: "用这张", onClick: onClose }}>
      <div className="flex flex-col gap-3">
        <KitSegment label="头像包" value={tab} onChange={setTab} options={PACKS.map((x) => ({ value: x.id, label: x.name, count: x.count }))} />
        <div className="grid grid-cols-8 gap-2">
          {faces.map((f, i) => (
            <button key={i} type="button" className={`grid place-items-center rounded-lg p-1.5 hover:bg-muted ${i === 3 ? "bg-accent ring-2 ring-primary" : ""}`}>
              <KitAvatar face={f} name={`${p.name} ${i + 1}`} size="lg" />
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Button variant="outline" size="sm">
            <ImagePlus /> 上传一张
          </Button>
          <span>选 GIF 照常圆框里拖动缩放, 存成仍会动的 256 方形动图 (不超过 1 MB, 太大自动缩小或隔帧); 关掉 "保留动画" 只取第一帧</span>
          <Button variant="ghost" size="sm" className="ml-auto">
            恢复默认
          </Button>
        </div>
      </div>
    </KitOverlay>
  );
}

// 头像包详情: 自己的包能加图, 改名, 删图; 内置与插件的包只读
function PackDialog({ pack, onClose }: { pack: Pack | null; onClose: () => void }) {
  if (!pack) return null;
  const faces = Array.from({ length: pack.count }, (_, i) => (pack.motion ? gif(i, true) : mine(i)));
  return (
    <KitOverlay open onClose={onClose} title={`头像包 · ${pack.name}`} description={`${pack.source} · ${pack.count} 张 · ${pack.used} 个对象在用`} size="lg" action={{ label: "保存", onClick: onClose }}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-6 gap-3">
          {faces.map((f, i) => (
            <div key={i} className="flex flex-col items-center gap-1">
              <KitAvatar face={f} name={`${pack.name} ${i + 1}`} size="xl" />
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                {pack.motion && <Film className="size-3" aria-label="动图" />}#{i + 1}{i < pack.used ? " · 在用" : pack.motion ? ` · ${FRAMES} 帧` : ""}
              </span>
            </div>
          ))}
          <button type="button" className="flex size-14 flex-col items-center justify-center gap-1 self-start justify-self-center rounded-full border border-dashed border-border text-muted-foreground hover:bg-muted">
            <Plus className="size-4" />
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{pack.motion ? "拖进 GIF 或 zip 批量加; 每张照常裁成正方形, 动画保留; 删掉在用的图时那些对象回到默认。" : "拖进图片或 zip 批量加; 每张裁成正方形存一份, 删掉在用的图时那些对象回到默认。"}</p>
      </div>
    </KitOverlay>
  );
}
