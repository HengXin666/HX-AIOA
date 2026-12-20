import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { AVATAR_BANNED_GLYPHS, CHANNEL_GLYPH, SENDER_GLYPH, SENDER_GLYPH_PREFIX, SENDER_TYPE_GLYPH } from "@hx-aioa/protocol";

// 头像核对 (#394, #462, #469, #757): 两端头像只走 KitAvatar, 兜底只有协议定的三种 (认不出品牌的 Agent 是按种子选的内置二次元头像 animeAvatarIndex, 人与非账号来源是 FACE_GLYPH, 群与工作区 / 项目 / 域是 PLACE_GLYPH); 首字, 别的人形 / 机器人 / 齿轮 / 文件夹图标, 灰圆, 按哈希配吉祥物都不许回来;
// KitAvatar 必须给 face, 画人只经 PersonAvatar(uid) / PersonFace(uid) (按 uid 取账号头像)。
// 由 pnpm run check:kit 调用; --self-test 用埋好的反例自测守卫本身; --rev <提交> 扫那个提交的代码 (证明守卫抓得到当时的错)。
export const WEB_SCOPE = "client/web/src";
export const ANDROID_SCOPES = ["client/android/ui/src", "client/android/app/src", "client/android/gallery/src"];
// 唯一允许画头像的件
export const WEB_KIT_AVATAR = "client/web/src/ui/kit/avatar.tsx";
export const KT_KIT_AVATAR = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/KitAvatar.kt";
const PROTOCOL_UI_KIT = "protocol/src/v1/ui-kit.ts";
// 发送者头像的来源图形表 (#859, 切点 ui.sender.face), 与协议 sender-look.ts 同值
export const KT_SENDER_LOOK = "client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/SenderLook.kt";
// 看板娘只给云 Agent 账号形象 (#187, 用户可自选) 与截图假头像用, 这些路径以外不许按哈希配吉祥物
const MASCOT_OK = [WEB_KIT_AVATAR, KT_KIT_AVATAR, "client/web/src/ui/kit/avatar.check.tsx", "/cloudagent/"];
// 画人的唯一入口 (#469): 只有这些文件能造人的 Face; 安卓只管 App (画廊与截图测试没有账号, 直接写 Face.Person)
export const WEB_PERSON_ENTRY = "client/web/src/ui/people/PersonAvatar.tsx";
export const KT_PERSON_ENTRY = ["client/android/app/src/main/java/com/hengxin/aioa/ui/chat/Senders.kt", "client/android/app/src/main/java/com/hengxin/aioa/ui/chat/Avatars.kt"];
const KT_PERSON_SCOPE = "client/android/app/src";
const PERSON_OK = [WEB_KIT_AVATAR, KT_KIT_AVATAR, WEB_PERSON_ENTRY, ...KT_PERSON_ENTRY, "client/web/src/ui/kit/avatar.check.tsx"];
const WEB_PERSON: Rule = [/\bkind:\s*"person"/, '画人改用 <PersonAvatar uid=... /> (src/ui/people/PersonAvatar.tsx, 按 uid 经 faces.person 取账号头像), 不直接造 kind: "person" (#469)'];
const KT_PERSON: Rule = [/\bFace\.Person\(/, "画人改用 PersonFace(uid) (别人) / SelfAvatar (自己), 在 ui/chat/Senders.kt 与 Avatars.kt, 按 uid 取账号头像; 不直接造 Face.Person (#469)"];
const WEB_NO_FACE = '<KitAvatar> 没给 face= 就是漏传头像 (#469): 人改用 <PersonAvatar uid=... />, 其余写明 face={{ kind: "agent" | "place" | "chat" | "system" | "other" }}';
const KT_NO_FACE = "KitAvatar(..) 没给 Face 就是漏传头像 (#469): 人改用 PersonFace(uid) / SelfAvatar, 其余写明 Face.Agent / Face.Place / Face.System / Face.Other";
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

const lineAt = (text: string, i: number) => text.slice(0, i).split("\n").length;
const isComment = (text: string, i: number) => /^\s*(\/\/|\*|\/\*)/.test(text.slice(text.lastIndexOf("\n", i) + 1, i + 1));

/** KitAvatar 的每处调用都要给 face (JSX 可跨行; 安卓数到配对的右括号), 定义本身不算。 */
function noFace(file: string, text: string, kt: boolean): Hit[] {
  const out: Hit[] = [];
  for (const m of text.matchAll(kt ? /(?<!fun )\bKitAvatar\(/g : /<KitAvatar\b/g)) {
    const i = m.index;
    if (isComment(text, i)) continue;
    let args: string;
    if (kt) {
      let depth = 0;
      let j = i + m[0].length - 1;
      for (; j < text.length; j++) {
        if (text[j] === "(") depth++;
        else if (text[j] === ")" && --depth === 0) break;
      }
      args = text.slice(i, j);
    } else args = text.slice(i, text.indexOf(">", i));
    const ok = kt ? /\bFace\.|\bface\b|fallbackFace\(/.test(args) : /\bface=/.test(args);
    if (!ok) out.push({ file, line: lineAt(text, i), why: kt ? KT_NO_FACE : WEB_NO_FACE });
  }
  return out;
}

/** 扫一个文件的内容; kt 为安卓。只看代码行, 注释不算。 */
export function scanSource(file: string, text: string, kt: boolean): Hit[] {
  const path = file.replaceAll("\\", "/");
  const hits: Hit[] = path === WEB_KIT_AVATAR || path === KT_KIT_AVATAR ? [] : noFace(file, text, kt);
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
    const person = kt ? KT_PERSON : WEB_PERSON;
    if (person[0].test(line) && (!kt || path.startsWith(KT_PERSON_SCOPE)) && !PERSON_OK.includes(path)) at(person[1]);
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

/** 系统发送者的来源图形两端同值 (#859): 安卓 proto/SenderLook.kt 的 GLYPH / PREFIX / TYPE / CHANNEL / BANNED 与协议表逐项对上 (常量名按同文件的 const val 解开)。 */
export function senderParity(kt: string): Hit[] {
  const consts = new Map([...kt.matchAll(/const val (\w+) = "([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
  const val = (lit?: string, id?: string) => lit ?? consts.get(id ?? "") ?? `?${id}`;
  const block = (name: string) => {
    const i = kt.indexOf(`val ${name}:`);
    return i < 0 ? "" : kt.slice(i, kt.indexOf("\n\n", i) < 0 ? undefined : kt.indexOf("\n\n", i));
  };
  const pairs = (name: string) => {
    const b = block(name);
    const listed = [...b.matchAll(/listOf\(([^)]*)\)\.associateWith \{ (\w+) \}/g)].flatMap((m) => [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => `${x[1]}=${val(undefined, m[2])}`));
    return [...listed, ...[...b.matchAll(/(?:"([^"]+)"|\b([A-Z_]+)) to (?:"([^"]+)"|\b([A-Z_]+))/g)].map((m) => `${val(m[1], m[2])}=${val(m[3], m[4])}`)];
  };
  const same = (a: string[], b: string[]) => [...a].sort().join(",") === [...b].sort().join(",");
  const rows = (o: Readonly<Record<string, string>>) => Object.entries(o).map(([k, v]) => `${k}=${v}`);
  const out: Hit[] = [];
  const miss = (what: string) => out.push({ file: KT_SENDER_LOOK, line: 0, why: `${what} 与协议 sender-look.ts 不同 (#859)` });
  if (!same(pairs("GLYPH"), rows(SENDER_GLYPH))) miss("GLYPH");
  if (pairs("PREFIX").join(",") !== SENDER_GLYPH_PREFIX.map(([p, g]) => `${p}=${g}`).join(",")) miss("PREFIX (含顺序)");
  if (!same(pairs("TYPE"), rows(SENDER_TYPE_GLYPH))) miss("TYPE");
  if (!same(pairs("CHANNEL"), rows(CHANNEL_GLYPH))) miss("CHANNEL");
  if (!same([...block("BANNED").matchAll(/"([^"]+)"/g)].map((m) => m[1]!), [...AVATAR_BANNED_GLYPHS])) miss("BANNED");
  return out;
}

const PROTOCOL_AGENT_FACE = "protocol/src/v1/agent-face.ts";
const WEB_ANIME_DIR = "client/web/src/ui/kit/anime";
const KT_ANIME_DIR = "client/android/ui/src/commonMain/composeResources/drawable";
const KT_ANIME = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/AnimeFace.kt";

/** 内置二次元头像两端同一份 (#757): 协议 ANIME_AVATAR_COUNT 张, Web anime/NN.webp 与安卓 anime_avatar_NN.webp 从 01 连号且同字节, 两端清单都列满。 */
export function animeParity(): Hit[] {
  const count = Number(/ANIME_AVATAR_COUNT = (\d+)/.exec(readFileSync(PROTOCOL_AGENT_FACE, "utf8"))?.[1]);
  const nn = Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, "0"));
  const out: Hit[] = [];
  const web = readdirSync(WEB_ANIME_DIR).filter((f) => f.endsWith(".webp"));
  const kt = readdirSync(KT_ANIME_DIR).filter((f) => f.startsWith("anime_avatar_"));
  if (web.length !== count || kt.length !== count) out.push({ file: WEB_ANIME_DIR, line: 0, why: `内置二次元头像张数不齐: 协议 ${count}, Web ${web.length}, 安卓 ${kt.length}` });
  for (const n of nn) {
    const w = join(WEB_ANIME_DIR, `${n}.webp`);
    const k = join(KT_ANIME_DIR, `anime_avatar_${n}.webp`);
    if (!existsSync(w) || !existsSync(k) || !readFileSync(w).equals(readFileSync(k))) out.push({ file: k, line: 0, why: `第 ${n} 张两端不是同一份图` });
  }
  if ((readFileSync(WEB_KIT_AVATAR, "utf8").match(/"\.\/anime\/\d+\.webp"/g) ?? []).length !== count) out.push({ file: WEB_KIT_AVATAR, line: 0, why: `ANIME_AVATARS 没列满 ${count} 张` });
  if ((readFileSync(KT_ANIME, "utf8").match(/Res\.drawable\.anime_avatar_\d+/g) ?? []).length !== count) out.push({ file: KT_ANIME, line: 0, why: `ANIME_AVATARS 没列满 ${count} 张` });
  return out;
}

export function scanRepo(): Hit[] {
  const files = [...walk(WEB_SCOPE, /\.tsx?$/).map((f) => [f, false] as const), ...ANDROID_SCOPES.flatMap((d) => walk(d, /\.kt$/).map((f) => [f, true] as const))];
  return [...files.flatMap(([f, kt]) => scanSource(f, readFileSync(f, "utf8"), kt)), ...glyphParity(readFileSync(PROTOCOL_UI_KIT, "utf8"), readFileSync(KT_KIT_AVATAR, "utf8")), ...senderParity(readFileSync(KT_SENDER_LOOK, "utf8")), ...animeParity()];
}

/** 扫某个提交里的两端代码 (不碰工作区), 只看源文件规则。 */
export function scanRev(rev: string): Hit[] {
  const git = (...a: string[]) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28 });
  const files = git("ls-tree", "-r", "--name-only", rev, "--", WEB_SCOPE, ...ANDROID_SCOPES)
    .split("\n")
    .filter((f) => /\.tsx?$/.test(f) && f.startsWith(WEB_SCOPE) || (/\.kt$/.test(f) && !f.includes("/build/")));
  return files.flatMap((f) => scanSource(f, git("show", `${rev}:${f}`), f.endsWith(".kt")));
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
  // #469: 当年真出过的写法 (89f3c702 的 SenderCard / ProfileParts, #462 前的 Senders.kt)
  ["client/web/src/ui/chat/SenderCard.tsx", `  const face0 = who.kind === "agent" ? <AgentFace sourceId={m.source.id} name={name} /> : <KitAvatar id={face} name={name} size={CHAT_AVATAR_PX} />;`, false],
  ["client/web/src/ui/chat/ProfileParts.tsx", `            <ItemMedia>\n              <KitAvatar\n                name={b.name}\n                size="sm"\n              />`, false],
  ["client/web/src/ui/x/Rows.tsx", `const f = { kind: "person", photo: m.avatar };`, false],
  ["client/android/app/src/main/java/x/Senders.kt", `    else KitAvatar(sid ?: name, size, modifier, bmp, if (agent) brandOf(name, sid) else null)`, true],
  ["client/android/app/src/main/java/x/Rows.kt", `lead = { KitAvatar(m.name, 40.dp, Face.Person(img)) }`, true],
];
const GOOD: [string, string, boolean][] = [
  ["x/Row.tsx", `export function Row({ tags }) {\n  return tags.slice(0, 2).map((t) => <b>{t}</b>);\n}`, false],
  ["x/Rows.kt", `fun OverviewBoards() {\n    val head = all.take(1)\n}`, true],
  ["x/cloudagent/CaAvatar.kt", `fun AccountAvatar(id: String) = AvatarImage(avatarIndex(id), size)`, true],
  ["x/Card.tsx", `export function SenderAvatar() {\n  return (\n    <DropdownMenuItem onSelect={go}>\n      <Settings2 />\n    </DropdownMenuItem>\n  );\n}`, false],
  ["x/W.kt", `private fun People(r: WeekReport) {\n    val mx = peers.first().count\n}`, true],
  [WEB_PERSON_ENTRY, `  return <KitAvatar face={{ kind: "person", photo: avatar || faces.person(uid) }} name={name} />;`, false],
  ["client/web/src/ui/x/Rows.tsx", `<KitAvatar\n  face={{ kind: "chat", channel: c.channel, photo: c.avatar }}\n  name={t}\n/>`, false],
  [KT_PERSON_ENTRY[0]!, `    KitAvatar(name, size, Face.Person(img), modifier)`, true],
  ["client/android/gallery/src/main/kotlin/x/Demo.kt", `KitAvatar("小", 64.dp, com.hengxin.aioa.kit.Face.Person(null))`, true],
  ["client/android/app/src/main/java/x/Bus.kt", `else -> com.hengxin.aioa.kit.KitAvatar(n.id, size, com.hengxin.aioa.kit.Face.Agent(brandOf(n.title, n.id)))`, true],
  ["x/K.kt", `fun KitAvatar(seed: String, size: Dp, face: Face, modifier: Modifier = Modifier) {`, true],
];

if (process.argv[1]?.endsWith("check-avatars.ts")) {
  const rev = process.argv[process.argv.indexOf("--rev") + 1];
  if (process.argv.includes("--rev") && rev) {
    const hits = scanRev(rev);
    const mine = hits.filter((h) => h.why.includes("#469"));
    console.log(`${rev}: ${hits.length} 处头像问题, 其中 #469 (漏传 face / 绕过 PersonAvatar) ${mine.length} 处:\n- ${mine.map((h) => `${h.file}:${h.line}: ${h.why}`).join("\n- ")}`);
    process.exit(hits.length ? 1 : 0);
  } else if (process.argv.includes("--self-test")) {
    const missed = BAD.filter(([f, t, kt]) => scanSource(f, t, kt).length === 0).map(([f]) => f);
    const wrong = GOOD.filter(([f, t, kt]) => scanSource(f, t, kt).length > 0).map(([f]) => f);
    const P = `export const PLACE_GLYPH: Record<PlaceKind, string> = { workspace: "building-2", group: "messages-square" };\nexport const FACE_GLYPH = "user";`;
    const K = `const val FACE_GLYPH = "user"\nenum class PlaceKind(val glyph: String) { WORKSPACE("building-2"), GROUP("messages-square") }`;
    if (glyphParity(P, K).length || glyphParity(P, K.replace("\"user\"", "\"bot\"")).length !== 1 || glyphParity(P, K.replace("hash", "x").replace("messages-square", "hash")).length !== 1) wrong.push("glyphParity");
    const S = readFileSync(KT_SENDER_LOOK, "utf8");
    if (senderParity(S).length || senderParity(S.replace("\"system:cf\" to \"cloud\"", "\"system:cf\" to \"bot\"")).length !== 1 || senderParity(S.replace("\"key:\" to", "\"keys:\" to")).length !== 1) wrong.push("senderParity");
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
