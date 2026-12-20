import { readFileSync } from "node:fs";
import { AVATAR_BANNED_GLYPHS, CHANNEL_GLYPH, SENDER_GLYPH, SENDER_GLYPH_PREFIX, SENDER_TYPE_GLYPH } from "@hx-aioa/protocol";

// 发送者图形表两端同值 (#859): 要读协议包, 所以不放进免依赖的 check-avatars.ts, 由 check:kit 经 tsx 跑
export const KT_SENDER_LOOK = "client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/SenderLook.kt";
type Hit = { file: string; line: number; why: string };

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

if (process.argv[1]?.endsWith("check-sender-look.ts")) {
  const S = readFileSync(KT_SENDER_LOOK, "utf8");
  if (process.argv.includes("--self-test")) {
    if (senderParity(S).length || senderParity(S.replace("\"key:\" to", "\"keys:\" to")).length !== 1) {
      console.error("发送者图形核对自测失败");
      process.exit(1);
    }
    console.log("发送者图形核对自测通过");
  } else {
    const hits = senderParity(S);
    if (hits.length) {
      console.error(`发送者图形核对失败:\n- ${hits.map((h) => `${h.file}: ${h.why}`).join("\n- ")}`);
      process.exit(1);
    }
    console.log("发送者图形核对通过: 安卓 SenderLook.kt 与协议 sender-look.ts 同表");
  }
}
