import { readFileSync, writeFileSync } from "node:fs";
import { ANIME_PARTS, ANIME_SLOTS, animeFace, animePick, type AnimeLayer, type AnimePartKind, type AnimePaletteKind } from "../protocol/src/v1/agent-face";

// 二次元默认头像 (#757): 安卓的部件表由协议 anime-face.json 生成, 挑法的对照样例由协议 animePick 算出; 两端同一份部件, 同一个种子挑得一样
// pnpm run gen:anime-face 重新生成; --check 只核对生成物是否最新 (check:kit 调)
export const KT_OUT = "client/android/ui/src/commonMain/kotlin/com/hengxin/aioa/kit/AnimeFaceParts.kt";
export const FIXTURE = "protocol/fixtures/anime-face/picks.json";
// 对照样例的种子: 人的 uid, Agent 的来源 id, 生成的种子, 中文名, 空串
const SEEDS = ["u1", "u2", "ctx:g1", "ctx:g1.mj3k2x0", "src_codex", "小明", "dm:u1:u2", "", "seed-0", "seed-1", "seed-2", "seed-3"];
const PALETTES: AnimePaletteKind[] = ["bg", "hair", "skin", "eye", "cloth", "acc"];
const PARTS: AnimePartKind[] = ["deco", "back", "neck", "cloth", "face", "blush", "eyes", "mouth", "front", "acc"];

const q = (s: string) => JSON.stringify(s);
const num = (n: number) => `${n}f`;
const layer = (l: AnimeLayer) => `L(${[q(l.d), l.fill ? q(l.fill) : "null", l.stroke ? q(l.stroke) : "null", l.w !== undefined ? num(l.w) : "null", l.o !== undefined ? num(l.o) : "null"].join(", ")})`;
const map = (m: Record<string, string>) => `mapOf(${Object.entries(m).map(([k, v]) => `${q(k)} to ${q(v)}`).join(", ")})`;

/** 每张部件表一个函数 (免得一个初始化方法超过 JVM 64KB), 属性按需取一次。 */
export function kotlin(): string {
  const p = ANIME_PARTS;
  const out = [
    "// 由 pnpm run gen:anime-face 从 protocol/src/v1/anime-face.json 生成, 不要手改 (#757)",
    "package com.hengxin.aioa.kit",
    "",
    "/** 二次元头像的一层: d 是 100x100 坐标的路径, fill / stroke 是调色板键或色值, w 线宽, o 不透明度。 */",
    "data class AnimeLayer(val d: String, val fill: String? = null, val stroke: String? = null, val w: Float? = null, val o: Float? = null)",
    "",
    "private typealias L = AnimeLayer",
    "",
    "/** 部件与调色板 (与协议 anime-face.json 同一份); 挑法在 AnimeFace.kt。 */",
    "internal object AnimeFaceParts {",
    `    const val BG = ${q(p.bg)}`,
    `    val slots: List<String> = listOf(${ANIME_SLOTS.map(q).join(", ")})`,
    `    val fixed: Map<String, String> = ${map(p.fixed)}`,
    ...PALETTES.map((k) => `    val ${k}Palette: List<Map<String, String>> by lazy { ${k}Colors() }`),
    ...PARTS.map((k) => `    val ${k}: List<List<AnimeLayer>> by lazy { ${k}Parts() }`),
    `    val accAvoid: Map<Int, List<Int>> = mapOf(${Object.entries(p.accAvoid).map(([k, v]) => `${k} to listOf(${(v.back ?? []).join(", ")})`).join(", ")})`,
    "}",
    "",
    ...PALETTES.flatMap((k) => [`private fun ${k}Colors(): List<Map<String, String>> = listOf(`, ...p.palettes[k].map((m) => `    ${map(m)},`), ")", ""]),
    ...PARTS.flatMap((k) => [`private fun ${k}Parts(): List<List<AnimeLayer>> = listOf(`, ...p.parts[k].map((ls) => `    listOf(${ls.map(layer).join(", ")}),`), ")", ""]),
  ];
  return out.join("\n").replace(/\n+$/, "\n");
}

export function fixture(): string {
  const rows = SEEDS.map((seed) => ({ seed, pick: ANIME_SLOTS.map((s) => animePick(seed)[s]), layers: animeFace(seed).length, fill0: animeFace(seed)[0]!.fill }));
  return `${JSON.stringify({ 说明: "协议 animePick 的对照样例 (#757): pick 按 ANIME_SLOTS 顺序; 安卓 AnimeFaceTest 逐条核对, 由 pnpm run gen:anime-face 生成", slots: ANIME_SLOTS, rows }, null, 2)}\n`;
}

if (process.argv[1]?.endsWith("gen-anime-face.ts")) {
  const want: [string, string][] = [
    [KT_OUT, kotlin()],
    [FIXTURE, fixture()],
  ];
  if (process.argv.includes("--check")) {
    const stale = want.filter(([f, t]) => {
      try {
        return readFileSync(f, "utf8") !== t;
      } catch {
        return true;
      }
    });
    if (stale.length) {
      console.error(`二次元头像的生成物过期: ${stale.map(([f]) => f).join(", ")}; 跑 pnpm run gen:anime-face`);
      process.exit(1);
    }
    console.log(`二次元头像生成物最新: ${want.length} 个文件`);
  } else {
    for (const [f, t] of want) writeFileSync(f, t);
    console.log(`已生成 ${want.map(([f]) => f).join(", ")}`);
  }
}
