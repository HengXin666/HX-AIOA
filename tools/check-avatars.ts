import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 头像核对 (#394, #462): 两端头像只走 KitAvatar, 兜底只有协议定的中性图形 (FACE_GLYPH / PLACE_GLYPH); 首字, 别的人形 / 机器人 / 齿轮 / 文件夹图标, 灰圆, 按哈希配吉祥物都不许回来。
// 由 npm run check:kit 调用; node --import tsx tools/check-avatars.ts --self-test 用埋好的反例自测守卫本身。
export const WEB_SCOPE = "client/web/src";
export const ANDROID_SCOPES = ["client/android/ui/src", "client/android/app/src", "client/android/gallery/src"];
// 唯一允许画头像的件
export const WEB_KIT_AVATAR = "client/web/src/ui/kit/avatar.tsx";
export const KT_KIT_AVATAR = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/KitAvatar.kt";
const PROTOCOL_UI_KIT = "protocol/src/v1/ui-kit.ts";
// 看板娘只给云 Agent 账号形象 (#187, 用户可自选) 与截图假头像用, 这些路径以外不许按哈希配吉祥物
const MASCOT_OK = [WEB_KIT_AVATAR, KT_KIT_AVATAR, "client/web/src/ui/kit/avatar.check.tsx", "/cloudagent/", "client/web/src/ui/dev/harness.tsx"];
const MASCOT_PICK: Rule = [/\bmascotOf\(|\bmascotIndex\(|\bMascotAvatar\(|\bavatarIndex\(|\bmascotPainter\(/, "按哈希给人 / Agent 配吉祥物 (#462), 没图用 KitAvatar 的中性人形"];

type Rule = [RegExp, string];
// 任何地方都不许出现的写法
const WEB_ANYWHERE: Rule[] = [
  [/\bAvatarFallback\b/, "HX-UI AvatarFallback 会写首字, 头像用 KitAvatar (兜底吉祥物)"],
  [/from\s+"@hx\/ui\/ui\/avatar"/, "直接用 HX-UI Avatar, 改用 src/ui/kit 的 KitAvatar"],
  [/<svg[^`]*<text\b/, "拼 SVG 写字当图 (假头像), 截图假头像用 mockAvatar (吉祥物图)"],
];
const KT_ANYWHERE: Rule[] = [
  [/\bLetterAvatar\b|\binitialOf\b/, "文字头像, 改用 KitAvatar / MascotAvatar"],
  [/\bfun Initial\(|(^|[^\w.])Initial\(/, "首字头像 Initial, 改用 KitAvatar / MascotAvatar"],
  [/\bLocalMascot\b/, "可空的 LocalMascot 会留下 '没提供就画首字' 的分支, 直接用 kit 的 MascotAvatar"],
  [/\b(GlassGlyph|Glyph)\(\s*"bot"/, "行首用通用机器人图标, Agent 用 KitAvatar (品牌或吉祥物)"],
];
// 名字以头像词结尾的函数 / 组件 (xxAvatar, xxFace, Initial, Letter, Mascot) 体内不许出现的写法
const AVATAR_FN = /(Avatar|Face|Faces|Initials?|Letter|Mascot)$/;
const FIRST_CHAR = /\.slice\(0,\s*[12]\)|\.charAt\(0\)|\.at\(0\)|\]\s*\[0\]|\.substring\(0,\s*1\)|\btake\(1\)|firstOrNull\s*\{\s*it\.isLetter|\.find\(\(\w+\)\s*=>\s*\/\[|\.(toUpperCase|uppercase)\(\)/;
const WEB_GENERIC = /<(Bot|User|UserRound|Users|UsersRound|CircleUser|CircleUserRound|UserCircle|Folder|Cog|Settings|Settings2)\b/;
const KT_GENERIC = /Icon\(\s*"(bot|user|users|user-round|circle-user|folder|settings|cog)"/;
// 菜单项与按钮里的图标不是头像
const MENU = /MenuItem|<Button\b/;

const WEB_DECL = /^(export\s+)?(default\s+)?(async\s+)?(function\s+(\w+)|const\s+(\w+)\s*[:=])/;
const KT_DECL = /^(public\s+|internal\s+|private\s+)?(fun\s+(?:\w+\.)?(\w+)|val\s+(\w+))/;

export type Hit = { file: string; line: number; why: string };

/** 扫一个文件的内容; kt 为安卓。只看代码行, 注释不算。 */
export function scanSource(file: string, text: string, kt: boolean): Hit[] {
  const hits: Hit[] = [];
  const anywhere = kt ? KT_ANYWHERE : WEB_ANYWHERE;
  let decl = "";
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const m = (kt ? KT_DECL : WEB_DECL).exec(line);
    if (m) decl = (kt ? (m[3] ?? m[4]) : (m[5] ?? m[6])) ?? "";
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    const at = (why: string) => hits.push({ file, line: i + 1, why });
    for (const [re, why] of anywhere) if (re.test(line) && !(file === WEB_KIT_AVATAR && re === WEB_ANYWHERE[1]![0])) at(why);
    if (MASCOT_PICK[0].test(line) && !MASCOT_OK.some((p) => file.replaceAll("\\", "/").includes(p))) at(MASCOT_PICK[1]);
    if (!AVATAR_FN.test(decl) || file === WEB_KIT_AVATAR || file === KT_KIT_AVATAR) return;
    if (FIRST_CHAR.test(line)) at(`头像 ${decl} 里取名字首字, 没图时用 KitAvatar 的吉祥物兜底`);
    const inMenu = lines.slice(Math.max(0, i - 2), i + 1).some((l) => MENU.test(l));
    if ((kt ? KT_GENERIC : WEB_GENERIC).test(line) && !inMenu) at(`头像 ${decl} 里用了通用人形 / 机器人 / 齿轮 / 文件夹图标`);
  });
  return hits;
}

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (f === "build" || f === "node_modules") continue;
    if (statSync(p).isDirectory()) walk(p, ext, out);
    else if (ext.test(f)) out.push(p);
  }
  return out;
}

/** 兜底图形两端同值: 协议 FACE_GLYPH / PLACE_GLYPH 与安卓 KitAvatar.kt 的 FACE_GLYPH / PlaceKind 逐个对上。 */
export function glyphParity(protocol: string, kt: string): Hit[] {
  const face = (re: RegExp, s: string) => re.exec(s)?.[1];
  const places = (s: string, re: RegExp) => [...s.matchAll(re)].map((m) => m[1]).join(",");
  const out: Hit[] = [];
  if (face(/FACE_GLYPH = "([^"]+)"/, protocol) !== face(/const val FACE_GLYPH = "([^"]+)"/, kt)) out.push({ file: KT_KIT_AVATAR, line: 0, why: "FACE_GLYPH 与协议 ui-kit.ts 不同" });
  const proto = /PLACE_GLYPH[^=]*= \{([^}]*)\}/.exec(protocol)?.[1] ?? "";
  if (places(proto, /:\s*"([^"]+)"/g) !== places(kt.slice(kt.indexOf("enum class PlaceKind")), /[A-Z]+\("([^"]+)"\)/g)) out.push({ file: KT_KIT_AVATAR, line: 0, why: "PlaceKind 图形与协议 PLACE_GLYPH 不同" });
  return out;
}

export function scanRepo(): Hit[] {
  const files = [...walk(WEB_SCOPE, /\.tsx?$/).map((f) => [f, false] as const), ...ANDROID_SCOPES.flatMap((d) => walk(d, /\.kt$/).map((f) => [f, true] as const))];
  return [...files.flatMap(([f, kt]) => scanSource(f, readFileSync(f, "utf8"), kt)), ...glyphParity(readFileSync(PROTOCOL_UI_KIT, "utf8"), readFileSync(KT_KIT_AVATAR, "utf8"))];
}

// 守卫自测: 每条反例都必须被抓到, 每条正例都不能误报
const BAD: [string, string, boolean][] = [
  ["x/UserAvatar.tsx", `export function UserAvatar({ name }) {\n  return <Avatar><AvatarFallback>{name.slice(0, 1)}</AvatarFallback></Avatar>;\n}`, false],
  ["x/Mail.tsx", `export function MailAvatar({ label }) {\n  const ch = [...label.trim()].find((c) => /[\\p{L}]/u.test(c))?.toUpperCase();\n  return <span>{ch}</span>;\n}`, false],
  ["x/Face.tsx", `export function AgentFace() {\n  return <span><Bot /></span>;\n}`, false],
  ["x/a.tsx", `import { Avatar } from "@hx/ui/ui/avatar";`, false],
  ["x/m.harness.tsx", "const svg = `<svg xmlns=\"http://www.w3.org/2000/svg\"><rect/><text x=\"32\">${label.slice(0, 1)}</text></svg>`;", false],
  ["x/A.kt", `@Composable\nfun ConvAvatar(letter: String) {\n    Text(letter.take(1).uppercase(), c.text, 14)\n}`, true],
  ["x/B.kt", `fun Initial(text: String, sizeDp: Int) {}`, true],
  ["x/C.kt", `    lead = { Initial("小", FACE) }`, true],
  ["x/D.kt", `val face = LocalMascot.current`, true],
  ["x/E.kt", `fun MentionAvatar() {\n    Icon("users", c.text, 16.dp)\n}`, true],
  ["x/F.kt", `    MetaRow("Codex", lead = { GlassGlyph("bot", tone) })`, true],
  ["x/Inner.kt", `internal fun Face(name: String) = GlassBox { Text(name.take(1), c.text, 15) }`, true],
  ["x/Face.kt", `fun SelfAvatar(size: Dp) {\n    MascotAvatar(key, size)\n}`, true],
  ["x/Senders.kt", `        else -> Box(modifier) { AvatarImage(avatarIndex(sid ?: name), size) }`, true],
  ["x/Mentions.tsx", `const icon = (c) => <img src={mascotOf(c.id)} />;`, false],
];
const GOOD: [string, string, boolean][] = [
  ["x/Row.tsx", `export function Row({ tags }) {\n  return tags.slice(0, 2).map((t) => <b>{t}</b>);\n}`, false],
  ["x/Rows.kt", `fun OverviewBoards() {\n    val head = all.take(1)\n}`, true],
  ["x/cloudagent/CaAvatar.kt", `fun AccountAvatar(id: String) = AvatarImage(avatarIndex(id), size)`, true],
  ["x/Card.tsx", `export function SenderAvatar() {\n  return (\n    <DropdownMenuItem onSelect={go}>\n      <Settings2 />\n    </DropdownMenuItem>\n  );\n}`, false],
  ["x/W.kt", `private fun People(r: WeekReport) {\n    val mx = peers.first().count\n}`, true],
];

if (process.argv[1]?.endsWith("check-avatars.ts")) {
  if (process.argv.includes("--self-test")) {
    const missed = BAD.filter(([f, t, kt]) => scanSource(f, t, kt).length === 0).map(([f]) => f);
    const wrong = GOOD.filter(([f, t, kt]) => scanSource(f, t, kt).length > 0).map(([f]) => f);
    const P = `export const PLACE_GLYPH: Record<PlaceKind, string> = { workspace: "building-2", group: "messages-square" };\nexport const FACE_GLYPH = "user";`;
    const K = `const val FACE_GLYPH = "user"\nenum class PlaceKind(val glyph: String) { WORKSPACE("building-2"), GROUP("messages-square") }`;
    if (glyphParity(P, K).length || glyphParity(P, K.replace("\"user\"", "\"bot\"")).length !== 1 || glyphParity(P, K.replace("hash", "x").replace("messages-square", "hash")).length !== 1) wrong.push("glyphParity");
    if (missed.length || wrong.length) {
      console.error(`头像守卫自测失败: 漏报 ${missed.join(", ") || "无"}; 误报 ${wrong.join(", ") || "无"}`);
      process.exit(1);
    }
    console.log(`头像守卫自测通过: ${BAD.length} 条反例都抓到, ${GOOD.length} 条正例不误报`);
  } else {
    const hits = scanRepo();
    if (hits.length) {
      console.error(`头像核对失败 (${hits.length} 处), 头像一律 KitAvatar, 兜底只有中性图形 (#394 #462):\n- ${hits.map((h) => `${h.file}:${h.line}: ${h.why}`).join("\n- ")}`);
      process.exit(1);
    }
    console.log("头像核对通过: 两端没有首字 / 通用图标 / 哈希吉祥物头像, 兜底图形两端同值");
  }
}
