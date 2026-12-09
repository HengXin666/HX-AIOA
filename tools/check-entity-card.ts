import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 实体资料页头只有一个件 (#535 entity-card): 页面里 "头像 + 几行内一个加粗名字" 就是在另拼一个资料头, 改用 KitEntityHead。
// pnpm run check:kit 调它; --self-test 先自测正反例。还没迁的地方登记在 ALLOW, 只减不增。
const WINDOW = 6;
const SCOPES: { dir: string; ext: RegExp; face: RegExp; bold: RegExp; skip: RegExp[] }[] = [
  {
    dir: "client/web/src/ui",
    ext: /\.tsx$/,
    face: /<(PersonAvatar|KitAvatar|AgentFace|AccountAvatar|AvatarImage|SenderFace|WorkspaceFace|ProjectFace)\b/,
    bold: /font-semibold/,
    skip: [/\/kit\//, /\.harness\.tsx$/, /dev-harness/, /\/ui\/dev\//, /\.check\.tsx?$/],
  },
  {
    dir: "client/android/app/src/main/java",
    ext: /\.kt$/,
    face: /\b(SenderFace|PersonFace|SelfAvatar|GroupAvatar|PlaceAvatar|KitAvatar|AgentFace|AvatarImage|MascotAvatar|UploadingAvatar|WsFace)\(/,
    bold: /FontWeight\.SemiBold/,
    skip: [/\/build\//],
  },
];

// 不是资料头的同形写法 (横幅, 列表行) 也登记在这里, 写明原因。迁移中 #535: 这些文件里的资料头等头像更换件 (image 模式, hxoa/oa_1-535-spec) 落地后再迁; 迁完删掉对应行
const ALLOW: Record<string, string> = {
  "client/web/src/ui/chat/SenderEdit.tsx": "迁移中 #535: 发送者 名字与头像 对话框, 头像更换归 image 模式",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/MessageBanner.kt": "不是资料头: 新消息横幅 (群头像 + 群名 + 摘要)",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/Senders.kt": "迁移中 #535: 发送者 名字与头像 抽屉, 头像更换归 image 模式",
  "client/android/app/src/main/java/com/hengxin/aioa/ui/cloudagent/CaAccountInfo.kt": "迁移中 #535: 云 Agent 账号详情头, 头像选择归 image 模式",
};

/** 一份源码里有几处 "头像后 WINDOW 行内出现加粗名字"。 */
export function hits(src: string, face: RegExp, bold: RegExp): number[] {
  const lines = src.split("\n");
  const out: number[] = [];
  lines.forEach((l, i) => {
    if (!face.test(l) || /^\s*(\/\/|\*)/.test(l)) return;
    if (lines.slice(i, i + WINDOW).some((x) => bold.test(x))) out.push(i + 1);
  });
  return out;
}

function walk(dir: string, ext: RegExp, skip: RegExp[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, ext, skip, out);
    else if (ext.test(f) && !skip.some((re) => re.test(p))) out.push(p);
  }
  return out;
}

function selfTest(): void {
  const [web, kt] = [SCOPES[0]!, SCOPES[1]!];
  const bad = [
    [web, `<PersonAvatar uid={u} size="lg" />\n<div>\n<p className="truncate text-base font-semibold">{n}</p>`],
    [kt, `SenderFace(sid, n, 64.dp)\nColumn {\n    Text(n, c.text, 20, weight = FontWeight.SemiBold)`],
  ] as const;
  const good = [
    [web, `<KitEntityHead avatar={<PersonAvatar uid={u} size={KIT_ENTITY_FACE.page} />} name={n} />`],
    [kt, `KitEntityHead(n) { SenderFace(sid, n, KitEntitySize.Card.face) }\nText(t, c.text, 15)`],
    [web, `<PersonAvatar uid={u} />\n<span>{n}</span>\n\n\n\n\n\n<p className="font-semibold">x</p>`],
  ] as const;
  const miss = bad.filter(([s, src]) => !hits(src, s.face, s.bold).length).length + good.filter(([s, src]) => hits(src, s.face, s.bold).length).length;
  if (miss) {
    console.error(`资料头守卫自测失败 ${miss} 条`);
    process.exit(1);
  }
}

selfTest();
const errs: string[] = [];
const seen = new Set<string>();
for (const s of SCOPES)
  for (const f of walk(s.dir, s.ext, s.skip)) {
    const at = hits(readFileSync(f, "utf8"), s.face, s.bold);
    if (!at.length) continue;
    seen.add(f);
    if (!ALLOW[f]) errs.push(`${f}:${at.join(",")}: 头像旁自己拼了加粗名字, 实体资料头改用 KitEntityHead (docs/design/ui-spec/patterns/entity-card.md)`);
  }
for (const f of Object.keys(ALLOW)) if (!seen.has(f)) errs.push(`${f} 已经迁完, 从 tools/check-entity-card.ts 的 ALLOW 删掉`);
if (errs.length) {
  console.error(`资料头核对失败 (${errs.length} 处):\n- ${errs.join("\n- ")}`);
  process.exit(1);
}
console.log(`资料头核对通过: 自测通过, 迁移中 ${Object.keys(ALLOW).length} 个文件`);
