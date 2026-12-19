// 由 pnpm run gen:anime-face 从 protocol/src/v1/anime-face.json 生成, 不要手改 (#757)
package com.hengxin.aioa.kit

/** 二次元头像的一层: d 是 100x100 坐标的路径, fill / stroke 是调色板键或色值, w 线宽, o 不透明度。 */
data class AnimeLayer(val d: String, val fill: String? = null, val stroke: String? = null, val w: Float? = null, val o: Float? = null)

private typealias L = AnimeLayer

/** 部件与调色板 (与协议 anime-face.json 同一份); 挑法在 AnimeFace.kt。 */
internal object AnimeFaceParts {
    const val BG = "M0 0H100V100H0Z"
    val slots: List<String> = listOf("deco", "back", "cloth", "clothColor", "face", "skin", "blush", "eyes", "eyeColor", "mouth", "front", "hairColor", "bgColor", "acc", "accColor")
    val fixed: Map<String, String> = mapOf("line" to "#4A3236", "white" to "#FFFFFF", "blush" to "#FF7C99", "mouth" to "#C9455F", "tongue" to "#FF8FA6", "gold" to "#FFD34E", "leaf" to "#7DCB68")
    val bgPalette: List<Map<String, String>> by lazy { bgColors() }
    val hairPalette: List<Map<String, String>> by lazy { hairColors() }
    val skinPalette: List<Map<String, String>> by lazy { skinColors() }
    val eyePalette: List<Map<String, String>> by lazy { eyeColors() }
    val clothPalette: List<Map<String, String>> by lazy { clothColors() }
    val accPalette: List<Map<String, String>> by lazy { accColors() }
    val deco: List<List<AnimeLayer>> by lazy { decoParts() }
    val back: List<List<AnimeLayer>> by lazy { backParts() }
    val neck: List<List<AnimeLayer>> by lazy { neckParts() }
    val cloth: List<List<AnimeLayer>> by lazy { clothParts() }
    val face: List<List<AnimeLayer>> by lazy { faceParts() }
    val blush: List<List<AnimeLayer>> by lazy { blushParts() }
    val eyes: List<List<AnimeLayer>> by lazy { eyesParts() }
    val mouth: List<List<AnimeLayer>> by lazy { mouthParts() }
    val front: List<List<AnimeLayer>> by lazy { frontParts() }
    val acc: List<List<AnimeLayer>> by lazy { accParts() }
    val accAvoid: Map<Int, List<Int>> = mapOf(2 to listOf(5), 6 to listOf(3), 7 to listOf(5), 8 to listOf(5))
}

private fun bgColors(): List<Map<String, String>> = listOf(
    mapOf("bg" to "#FFE3EC", "bgDeco" to "#FFC6D8", "tone" to "pink"),
    mapOf("bg" to "#FFE9D6", "bgDeco" to "#FFD0AA", "tone" to "orange"),
    mapOf("bg" to "#FFF6CC", "bgDeco" to "#FFE58A", "tone" to "yellow"),
    mapOf("bg" to "#DDF5E8", "bgDeco" to "#B4E8CC", "tone" to "green"),
    mapOf("bg" to "#DCEFFF", "bgDeco" to "#B3DBFA", "tone" to "blue"),
    mapOf("bg" to "#ECE3FF", "bgDeco" to "#D3C2FB", "tone" to "purple"),
    mapOf("bg" to "#D9F5F5", "bgDeco" to "#A9E4E4", "tone" to "teal"),
    mapOf("bg" to "#F6EFE3", "bgDeco" to "#E8D9C0", "tone" to "brown"),
    mapOf("bg" to "#F3E6EA", "bgDeco" to "#E2C9D1", "tone" to "pink"),
    mapOf("bg" to "#E3E8FF", "bgDeco" to "#C3CDF8", "tone" to "blue"),
    mapOf("bg" to "#E7F0DC", "bgDeco" to "#CFE0BA", "tone" to "green"),
    mapOf("bg" to "#FFEDE1", "bgDeco" to "#FFD4BC", "tone" to "orange"),
)

private fun hairColors(): List<Map<String, String>> = listOf(
    mapOf("hair" to "#F7A8C4", "hairShade" to "#DB7A9F", "hairLight" to "#FFDCEA", "tone" to "pink"),
    mapOf("hair" to "#8EC5F2", "hairShade" to "#5D98CF", "hairLight" to "#D3E9FC", "tone" to "blue"),
    mapOf("hair" to "#B9A3E8", "hairShade" to "#8A71C8", "hairLight" to "#E4DAFA", "tone" to "purple"),
    mapOf("hair" to "#93DCC2", "hairShade" to "#5CB596", "hairLight" to "#D4F3E7", "tone" to "green"),
    mapOf("hair" to "#F6D586", "hairShade" to "#D9AA4E", "hairLight" to "#FFF1C8", "tone" to "yellow"),
    mapOf("hair" to "#9C6B4E", "hairShade" to "#71452E", "hairLight" to "#C99C7E", "tone" to "brown"),
    mapOf("hair" to "#433F55", "hairShade" to "#2A2736", "hairLight" to "#77718F", "tone" to "black"),
    mapOf("hair" to "#D9DDE8", "hairShade" to "#A8AFC2", "hairLight" to "#F5F7FB", "tone" to "gray"),
    mapOf("hair" to "#E2685E", "hairShade" to "#B5443A", "hairLight" to "#F8ACA4", "tone" to "red"),
    mapOf("hair" to "#F4A261", "hairShade" to "#D27935", "hairLight" to "#FBD3AE", "tone" to "orange"),
    mapOf("hair" to "#4E5E92", "hairShade" to "#33406A", "hairLight" to "#8494C4", "tone" to "blue"),
    mapOf("hair" to "#F2E4EA", "hairShade" to "#D4B9C5", "hairLight" to "#FFFFFF", "tone" to "pink"),
)

private fun skinColors(): List<Map<String, String>> = listOf(
    mapOf("skin" to "#FFE8DA", "skinShade" to "#F3C3AC"),
    mapOf("skin" to "#FDDDC9", "skinShade" to "#ECB596"),
    mapOf("skin" to "#F8D2B6", "skinShade" to "#E3A983"),
    mapOf("skin" to "#EDC2A3", "skinShade" to "#D39C78"),
    mapOf("skin" to "#FFEEE6", "skinShade" to "#F4CDBF"),
)

private fun eyeColors(): List<Map<String, String>> = listOf(
    mapOf("eye" to "#4A8FE7", "eyeDark" to "#1F4FA3", "eyeLight" to "#9CC8FF"),
    mapOf("eye" to "#8A63D2", "eyeDark" to "#4B2E91", "eyeLight" to "#C7B1F5"),
    mapOf("eye" to "#2DAA7E", "eyeDark" to "#11684A", "eyeLight" to "#8FE0C1"),
    mapOf("eye" to "#E35D8C", "eyeDark" to "#9C2452", "eyeLight" to "#FFADC9"),
    mapOf("eye" to "#E89A2C", "eyeDark" to "#9A5A0C", "eyeLight" to "#FFD48A"),
    mapOf("eye" to "#9A6142", "eyeDark" to "#55301C", "eyeLight" to "#D3A585"),
    mapOf("eye" to "#2B9BB0", "eyeDark" to "#125B6B", "eyeLight" to "#8FD9E6"),
    mapOf("eye" to "#D94848", "eyeDark" to "#8A1F1F", "eyeLight" to "#FF9F9F"),
    mapOf("eye" to "#D4A72C", "eyeDark" to "#7E5E0A", "eyeLight" to "#F7DC85"),
    mapOf("eye" to "#7C8799", "eyeDark" to "#3E4655", "eyeLight" to "#C3CAD6"),
)

private fun clothColors(): List<Map<String, String>> = listOf(
    mapOf("cloth" to "#FFFFFF", "clothShade" to "#E1E5EE", "tone" to "white"),
    mapOf("cloth" to "#3A4A78", "clothShade" to "#2A365A", "tone" to "blue"),
    mapOf("cloth" to "#F49AB8", "clothShade" to "#DC7499", "tone" to "pink"),
    mapOf("cloth" to "#8CC3F0", "clothShade" to "#69A6D9", "tone" to "blue"),
    mapOf("cloth" to "#F7D46B", "clothShade" to "#E2B647", "tone" to "yellow"),
    mapOf("cloth" to "#8FD1A5", "clothShade" to "#6BB685", "tone" to "green"),
    mapOf("cloth" to "#B9A2E6", "clothShade" to "#9A80D1", "tone" to "purple"),
    mapOf("cloth" to "#E86B6B", "clothShade" to "#C94F4F", "tone" to "red"),
    mapOf("cloth" to "#3A3A46", "clothShade" to "#26262F", "tone" to "black"),
)

private fun accColors(): List<Map<String, String>> = listOf(
    mapOf("acc" to "#FF5C7A", "accShade" to "#D93A5A", "tone" to "red"),
    mapOf("acc" to "#FF9F45", "accShade" to "#E07B1F", "tone" to "orange"),
    mapOf("acc" to "#5AA9F0", "accShade" to "#3784CC", "tone" to "blue"),
    mapOf("acc" to "#9B7BE8", "accShade" to "#7656C9", "tone" to "purple"),
    mapOf("acc" to "#43C59E", "accShade" to "#249E7A", "tone" to "green"),
    mapOf("acc" to "#FF8FC0", "accShade" to "#E0659D", "tone" to "pink"),
    mapOf("acc" to "#FFCB3D", "accShade" to "#E0A915", "tone" to "yellow"),
)

private fun decoParts(): List<List<AnimeLayer>> = listOf(
    listOf(),
    listOf(L("M10.4 22a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z", "bgDeco", null, null, null), L("M83.8 16a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z", "bgDeco", null, null, null), L("M7.2 50a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z", "bgDeco", null, null, null), L("M88.4 58a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z", "bgDeco", null, null, null), L("M18.4 9a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0Z", "bgDeco", null, null, null), L("M78.6 36a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z", "bgDeco", null, null, null)),
    listOf(L("M15 16Q16.32 20.68 21 22Q16.32 23.32 15 28Q13.68 23.32 9 22Q13.68 20.68 15 16Z", "bgDeco", null, null, null), L("M86 25.4Q87.01 28.99 90.6 30Q87.01 31.01 86 34.6Q84.99 31.01 81.4 30Q84.99 28.99 86 25.4Z", "bgDeco", null, null, null), L("M11 56.4Q11.79 59.21 14.6 60Q11.79 60.79 11 63.6Q10.21 60.79 7.4 60Q10.21 59.21 11 56.4Z", "bgDeco", null, null, null), L("M82 7Q82.66 9.34 85 10Q82.66 10.66 82 13Q81.34 10.66 79 10Q81.34 9.34 82 7Z", "bgDeco", null, null, null)),
    listOf(L("M12 47a38 38 0 1 0 76 0a38 38 0 1 0 -76 0Z", "bgDeco", null, null, 0.55f)),
    listOf(L("M14 27.78C8.12 24 11.06 19.8 14 22.74C16.94 19.8 19.88 24 14 27.78Z", "bgDeco", null, null, null), L("M87 25.06C82.24 22 84.62 18.6 87 20.98C89.38 18.6 91.76 22 87 25.06Z", "bgDeco", null, null, null), L("M10 60.52C6.08 58 8.04 55.2 10 57.16C11.96 55.2 13.92 58 10 60.52Z", "bgDeco", null, null, null), L("M90 65.24C84.96 62 87.48 58.4 90 60.92C92.52 58.4 95.04 62 90 65.24Z", "bgDeco", null, null, null)),
)

private fun backParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M22 52C20 30 33 17 50 17C67 17 80 30 78 52C78 62 74 70 70 72L30 72C26 70 22 62 22 52Z", "hair", "hairShade", 0.8f, null)),
    listOf(L("M21 50C19 27 33 16 50 16C67 16 81 27 79 50C79 62 81 70 83 76C76 80 68 79 64 75L36 75C32 79 24 80 17 76C19 70 21 62 21 50Z", "hair", "hairShade", 0.8f, null), L("M30 56H70V76H30Z", "hairShade", null, null, null)),
    listOf(L("M21 48C19 26 33 16 50 16C67 16 81 26 79 48C80 66 84 84 86 100L14 100C16 84 20 66 21 48Z", "hair", "hairShade", 0.8f, null), L("M30 56H70V100H30Z", "hairShade", null, null, null)),
    listOf(L("M27 36C13 35 6 52 8 68C9 78 13 86 19 93C17 83 18 73 22 65C25 58 27 50 29 42Z", "hair", "hairShade", 0.8f, null), L("M73 36C87 35 94 52 92 68C91 78 87 86 81 93C83 83 82 73 78 65C75 58 73 50 71 42Z", "hair", "hairShade", 0.8f, null), L("M22 52C20 30 33 17 50 17C67 17 80 30 78 52C78 62 74 70 70 72L30 72C26 70 22 62 22 52Z", "hair", "hairShade", 0.8f, null), L("M23.2 37a2.8 3.2 0 1 0 5.6 0a2.8 3.2 0 1 0 -5.6 0Z", "acc", null, null, null), L("M71.2 37a2.8 3.2 0 1 0 5.6 0a2.8 3.2 0 1 0 -5.6 0Z", "acc", null, null, null)),
    listOf(L("M60 22C78 8 97 22 92 46C90 58 85 66 80 73C82 61 82 48 73 36Z", "hair", "hairShade", 0.8f, null), L("M22 52C20 30 33 17 50 17C67 17 80 30 78 52C78 62 74 70 70 72L30 72C26 70 22 62 22 52Z", "hair", "hairShade", 0.8f, null), L("M61 23a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z", "acc", null, null, null)),
    listOf(L("M18 22a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z", "hair", "hairShade", 0.8f, null), L("M62 22a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z", "hair", "hairShade", 0.8f, null), L("M22 52C20 30 33 17 50 17C67 17 80 30 78 52C78 62 74 70 70 72L30 72C26 70 22 62 22 52Z", "hair", "hairShade", 0.8f, null)),
    listOf(L("M21 48C19 26 33 16 50 16C67 16 81 26 79 48C82 58 77 66 82 74C88 82 81 91 86 100L14 100C19 91 12 82 18 74C23 66 18 58 21 48Z", "hair", "hairShade", 0.8f, null), L("M30 56H70V100H30Z", "hairShade", null, null, null)),
)

private fun neckParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M44.5 66H55.5V82C55.5 84 44.5 84 44.5 82Z", "skin", null, null, null), L("M44.5 70C48 74.5 52 74.5 55.5 70V74C52 78 48 78 44.5 74Z", "skinShade", null, null, null)),
)

private fun clothParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M13 100C15 88 30 80 50 80C70 80 85 88 87 100Z", "cloth", null, null, null), L("M33 81.5L50 95L67 81.5C71 82.5 75 84.5 78 87L50 100L22 87C25 84.5 29 82.5 33 81.5Z", "white", null, null, null), L("M36 84L50 95L64 84", null, "cloth", 1.2f, null), L("M50 93L43 100H57Z", "acc", null, null, null)),
    listOf(L("M13 100C15 88 30 80 50 80C70 80 85 88 87 100Z", "cloth", null, null, null), L("M29 83C35 91 65 91 71 83C66 80.5 60 79.5 50 79.5C40 79.5 34 80.5 29 83Z", "clothShade", null, null, null), L("M45 87L44 98", null, "white", 1.4f, null), L("M55 87L56 98", null, "white", 1.4f, null)),
    listOf(L("M13 100C15 88 30 80 50 80C70 80 85 88 87 100Z", "cloth", null, null, null), L("M42.5 80L50 88L44 92.5L37.5 83Z", "white", null, null, null), L("M57.5 80L50 88L56 92.5L62.5 83Z", "white", null, null, null), L("M50 88L47.5 92L50 100L52.5 92Z", "acc", null, null, null)),
    listOf(L("M13 100C15 88 30 80 50 80C70 80 85 88 87 100Z", "cloth", null, null, null), L("M42 75.5H58V84.5C54 86.5 46 86.5 42 84.5Z", "clothShade", null, null, null)),
    listOf(L("M13 100C15 88 30 80 50 80C70 80 85 88 87 100Z", "cloth", null, null, null), L("M41.5 80.2L50 93L58.5 80.2C56 79.7 44 79.7 41.5 80.2Z", "skin", null, null, null), L("M41.5 80.2L50 93", null, "clothShade", 1.6f, null), L("M58.5 80.2L50 93", null, "clothShade", 1.6f, null), L("M48.9 96.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z", "white", null, null, null)),
)

private fun faceParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M25.5 52a24.5 24 0 1 0 49 0a24.5 24 0 1 0 -49 0Z", "skin", "skinShade", 0.8f, null)),
    listOf(L("M25.5 48C25.5 33 37 27 50 27C63 27 74.5 33 74.5 48C74.5 63 63 75.5 50 76.5C37 75.5 25.5 63 25.5 48Z", "skin", "skinShade", 0.8f, null)),
    listOf(L("M24 53a26 22.5 0 1 0 52 0a26 22.5 0 1 0 -52 0Z", "skin", "skinShade", 0.8f, null)),
)

private fun blushParts(): List<List<AnimeLayer>> = listOf(
    listOf(),
    listOf(L("M28.9 64.5a4.6 2.4 0 1 0 9.2 0a4.6 2.4 0 1 0 -9.2 0Z", "blush", null, null, 0.5f), L("M61.9 64.5a4.6 2.4 0 1 0 9.2 0a4.6 2.4 0 1 0 -9.2 0Z", "blush", null, null, 0.5f)),
    listOf(L("M29.3 64.5a4.2 2.2 0 1 0 8.4 0a4.2 2.2 0 1 0 -8.4 0Z", "blush", null, null, 0.35f), L("M62.3 64.5a4.2 2.2 0 1 0 8.4 0a4.2 2.2 0 1 0 -8.4 0Z", "blush", null, null, 0.35f), L("M30.6 65.4L32.4 63", null, "blush", 0.9f, 0.85f), L("M33.1 65.4L34.9 63", null, "blush", 0.9f, 0.85f), L("M35.6 65.4L37.4 63", null, "blush", 0.9f, 0.85f), L("M63.6 65.4L65.4 63", null, "blush", 0.9f, 0.85f), L("M66.1 65.4L67.9 63", null, "blush", 0.9f, 0.85f), L("M68.6 65.4L70.4 63", null, "blush", 0.9f, 0.85f)),
)

private fun eyesParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M34.6 57a5.4 6.6 0 1 0 10.8 0a5.4 6.6 0 1 0 -10.8 0Z", "white", null, null, null), L("M35.4 57.6a4.6 6 0 1 0 9.2 0a4.6 6 0 1 0 -9.2 0Z", "eye", null, null, null), L("M36.7 60.2a3.3 2.6 0 1 0 6.6 0a3.3 2.6 0 1 0 -6.6 0Z", "eyeLight", null, null, 0.9f), L("M37.6 57.3a2.4 3.2 0 1 0 4.8 0a2.4 3.2 0 1 0 -4.8 0Z", "eyeDark", null, null, null), L("M36.6 54.6a1.7 1.9 0 1 0 3.4 0a1.7 1.9 0 1 0 -3.4 0Z", "white", null, null, null), L("M41 59.6a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0Z", "white", null, null, null), L("M33.8 53Q40 47.2 46.2 53", null, "line", 2.2f, null), L("M33.8 53L32 51.6", null, "line", 1.5f, null), L("M54.6 57a5.4 6.6 0 1 0 10.8 0a5.4 6.6 0 1 0 -10.8 0Z", "white", null, null, null), L("M55.4 57.6a4.6 6 0 1 0 9.2 0a4.6 6 0 1 0 -9.2 0Z", "eye", null, null, null), L("M56.7 60.2a3.3 2.6 0 1 0 6.6 0a3.3 2.6 0 1 0 -6.6 0Z", "eyeLight", null, null, 0.9f), L("M57.6 57.3a2.4 3.2 0 1 0 4.8 0a2.4 3.2 0 1 0 -4.8 0Z", "eyeDark", null, null, null), L("M56.6 54.6a1.7 1.9 0 1 0 3.4 0a1.7 1.9 0 1 0 -3.4 0Z", "white", null, null, null), L("M61 59.6a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0Z", "white", null, null, null), L("M53.8 53Q60 47.2 66.2 53", null, "line", 2.2f, null), L("M66.2 53L68 51.6", null, "line", 1.5f, null)),
    listOf(L("M35 58.5Q40 52 45 58.5", null, "line", 2.2f, null), L("M55 58.5Q60 52 65 58.5", null, "line", 2.2f, null)),
    listOf(L("M35 58.2a5 5.4 0 1 0 10 0a5 5.4 0 1 0 -10 0Z", "white", null, null, null), L("M35.6 58.4a4.4 5 0 1 0 8.8 0a4.4 5 0 1 0 -8.8 0Z", "eye", null, null, null), L("M37.8 58.6a2.2 2.8 0 1 0 4.4 0a2.2 2.8 0 1 0 -4.4 0Z", "eyeDark", null, null, null), L("M37.3 56.8a1.3 1.4 0 1 0 2.6 0a1.3 1.4 0 1 0 -2.6 0Z", "white", null, null, null), L("M33 56.4H47V48H33Z", "skin", null, null, null), L("M34 56.4Q40 54.6 46 56.4", null, "line", 2f, null), L("M55 58.2a5 5.4 0 1 0 10 0a5 5.4 0 1 0 -10 0Z", "white", null, null, null), L("M55.6 58.4a4.4 5 0 1 0 8.8 0a4.4 5 0 1 0 -8.8 0Z", "eye", null, null, null), L("M57.8 58.6a2.2 2.8 0 1 0 4.4 0a2.2 2.8 0 1 0 -4.4 0Z", "eyeDark", null, null, null), L("M57.3 56.8a1.3 1.4 0 1 0 2.6 0a1.3 1.4 0 1 0 -2.6 0Z", "white", null, null, null), L("M53 56.4H67V48H53Z", "skin", null, null, null), L("M54 56.4Q60 54.6 66 56.4", null, "line", 2f, null)),
    listOf(L("M34.6 57a5.4 6.6 0 1 0 10.8 0a5.4 6.6 0 1 0 -10.8 0Z", "white", null, null, null), L("M35.4 57.6a4.6 6 0 1 0 9.2 0a4.6 6 0 1 0 -9.2 0Z", "eye", null, null, null), L("M36.7 60.2a3.3 2.6 0 1 0 6.6 0a3.3 2.6 0 1 0 -6.6 0Z", "eyeLight", null, null, 0.9f), L("M37.6 57.3a2.4 3.2 0 1 0 4.8 0a2.4 3.2 0 1 0 -4.8 0Z", "eyeDark", null, null, null), L("M36.6 54.6a1.7 1.9 0 1 0 3.4 0a1.7 1.9 0 1 0 -3.4 0Z", "white", null, null, null), L("M41 59.6a0.9 0.9 0 1 0 1.8 0a0.9 0.9 0 1 0 -1.8 0Z", "white", null, null, null), L("M33.8 53Q40 47.2 46.2 53", null, "line", 2.2f, null), L("M33.8 53L32 51.6", null, "line", 1.5f, null), L("M55 57Q60 61.2 65 57", null, "line", 2.2f, null), L("M65 57L66.6 55.8", null, "line", 1.4f, null)),
    listOf(L("M34.6 57a5.4 6.6 0 1 0 10.8 0a5.4 6.6 0 1 0 -10.8 0Z", "white", null, null, null), L("M35.4 57.6a4.6 6 0 1 0 9.2 0a4.6 6 0 1 0 -9.2 0Z", "eye", null, null, null), L("M36.7 60.2a3.3 2.6 0 1 0 6.6 0a3.3 2.6 0 1 0 -6.6 0Z", "eyeLight", null, null, 0.9f), L("M37.6 57.3a2.4 3.2 0 1 0 4.8 0a2.4 3.2 0 1 0 -4.8 0Z", "eyeDark", null, null, null), L("M38.7 52.6Q39.27 54.63 41.3 55.2Q39.27 55.77 38.7 57.8Q38.13 55.77 36.1 55.2Q38.13 54.63 38.7 52.6Z", "white", null, null, null), L("M41.1 59.8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z", "white", null, null, null), L("M33.8 53Q40 47.2 46.2 53", null, "line", 2.2f, null), L("M33.8 53L32 51.6", null, "line", 1.5f, null), L("M54.6 57a5.4 6.6 0 1 0 10.8 0a5.4 6.6 0 1 0 -10.8 0Z", "white", null, null, null), L("M55.4 57.6a4.6 6 0 1 0 9.2 0a4.6 6 0 1 0 -9.2 0Z", "eye", null, null, null), L("M56.7 60.2a3.3 2.6 0 1 0 6.6 0a3.3 2.6 0 1 0 -6.6 0Z", "eyeLight", null, null, 0.9f), L("M57.6 57.3a2.4 3.2 0 1 0 4.8 0a2.4 3.2 0 1 0 -4.8 0Z", "eyeDark", null, null, null), L("M58.7 52.6Q59.27 54.63 61.3 55.2Q59.27 55.77 58.7 57.8Q58.13 55.77 56.1 55.2Q58.13 54.63 58.7 52.6Z", "white", null, null, null), L("M61.1 59.8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z", "white", null, null, null), L("M53.8 53Q60 47.2 66.2 53", null, "line", 2.2f, null), L("M66.2 53L68 51.6", null, "line", 1.5f, null)),
    listOf(L("M36.6 58a3.4 4.4 0 1 0 6.8 0a3.4 4.4 0 1 0 -6.8 0Z", "eyeDark", null, null, null), L("M37.8 56.4a1.2 1.4 0 1 0 2.4 0a1.2 1.4 0 1 0 -2.4 0Z", "white", null, null, null), L("M40.5 59.6a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z", "white", null, null, null), L("M56.6 58a3.4 4.4 0 1 0 6.8 0a3.4 4.4 0 1 0 -6.8 0Z", "eyeDark", null, null, null), L("M57.8 56.4a1.2 1.4 0 1 0 2.4 0a1.2 1.4 0 1 0 -2.4 0Z", "white", null, null, null), L("M60.5 59.6a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z", "white", null, null, null)),
    listOf(L("M34 55.5Q39 49.5 45.5 53.5Q46 62 40 62.4Q35 61 34 55.5Z", "white", null, null, null), L("M36.2 57.6a3.8 4.8 0 1 0 7.6 0a3.8 4.8 0 1 0 -7.6 0Z", "eye", null, null, null), L("M38.8 57.8a1.2 3.4 0 1 0 2.4 0a1.2 3.4 0 1 0 -2.4 0Z", "eyeDark", null, null, null), L("M37.4 55.4a1.2 1.3 0 1 0 2.4 0a1.2 1.3 0 1 0 -2.4 0Z", "white", null, null, null), L("M32.8 56.2Q39 48.8 46.1 53", null, "line", 2.1f, null), L("M66 55.5Q61 49.5 54.5 53.5Q54 62 60 62.4Q65 61 66 55.5Z", "white", null, null, null), L("M56.2 57.6a3.8 4.8 0 1 0 7.6 0a3.8 4.8 0 1 0 -7.6 0Z", "eye", null, null, null), L("M58.8 57.8a1.2 3.4 0 1 0 2.4 0a1.2 3.4 0 1 0 -2.4 0Z", "eyeDark", null, null, null), L("M57.4 55.4a1.2 1.3 0 1 0 2.4 0a1.2 1.3 0 1 0 -2.4 0Z", "white", null, null, null), L("M67.2 56.2Q61 48.8 53.9 53", null, "line", 2.1f, null)),
)

private fun mouthParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M46.5 66.5Q50 69.8 53.5 66.5", null, "line", 1.6f, null)),
    listOf(L("M45.8 65.8Q50 66.8 54.2 65.8Q53.5 71.5 50 71.5Q46.5 71.5 45.8 65.8Z", "mouth", "line", 1.1f, null), L("M47.6 70.2Q50 68.2 52.4 70.2Q50 71.6 47.6 70.2Z", "tongue", null, null, null)),
    listOf(L("M45.5 66.2Q47.75 69.4 50 66.6Q52.25 69.4 54.5 66.2", null, "line", 1.5f, null)),
    listOf(L("M48.3 67.6a1.7 2.1 0 1 0 3.4 0a1.7 2.1 0 1 0 -3.4 0Z", "mouth", "line", 1f, null)),
    listOf(L("M47.5 67.4Q50 68.4 52.5 67.2", null, "line", 1.4f, null)),
    listOf(L("M48.6 67.6Q48.8 71.2 50.4 71Q52 70.8 51.6 67.5Z", "tongue", "line", 0.9f, null), L("M46.5 66.5Q50 69.8 53.5 66.5", null, "line", 1.6f, null)),
    listOf(L("M45.8 65.8Q50 66.8 54.2 65.8Q53.5 71.5 50 71.5Q46.5 71.5 45.8 65.8Z", "mouth", "line", 1.1f, null), L("M47.6 70.2Q50 68.2 52.4 70.2Q50 71.6 47.6 70.2Z", "tongue", null, null, null), L("M47.6 66.2L48.6 68.4L49.6 66.4Z", "white", null, null, null)),
)

private fun frontParts(): List<List<AnimeLayer>> = listOf(
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2C73 60.2 73 52.2 72 47.2Q69 51.2 65 45.2Q61 51.2 57 44.2Q53 50.2 49 44.2Q45 50.2 41 45.2Q37 51.2 33 45.2Q30 50.2 28 47.2C27 52.2 27 60.2 25 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64C73 58 73 50 72 45Q69 49 65 43Q61 49 57 42Q53 48 49 42Q45 48 41 43Q37 49 33 43Q30 48 28 45C27 50 27 58 25 64Z", "hair", "hairShade", 0.8f, null), L("M41 43Q42 36 44 30", null, "hairShade", 1f, 0.7f), L("M57 42Q57 35 56 29", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2C73 58.2 72 50.2 70 44.2C64 48.2 54 49.2 44 52.2C40 53.2 34 52.2 30 48.2C32 46.2 35 43.2 37 40.2C33 43.2 30 46.2 28.5 49.2C27.5 56.2 27 61.2 25 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64C73 56 72 48 70 42C64 46 54 47 44 50C40 51 34 50 30 46C32 44 35 41 37 38C33 41 30 44 28.5 47C27.5 54 27 59 25 64Z", "hair", "hairShade", 0.8f, null), L("M66 40Q58 44 48 46", null, "hairShade", 1f, 0.7f), L("M60 33Q54 38 44 42", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2C73 56.2 70 46.2 62 38.2C58 35.2 54 33.2 51 32.2L50 35.2L49 32.2C46 33.2 42 35.2 38 38.2C30 46.2 27 56.2 25 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64C73 54 70 44 62 36C58 33 54 31 51 30L50 33L49 30C46 31 42 33 38 36C30 44 27 54 25 64Z", "hair", "hairShade", 0.8f, null), L("M62 37Q66 44 69 54", null, "hairShade", 1f, 0.7f), L("M38 37Q34 44 31 54", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2C74 60.2 73 54.2 72 48.2L67 50.2L66 42.2L60 48.2L57 39.2L52 47.2L47 39.2L44 48.2L38 41.2L36 50.2L30 45.2L29 54.2C28 59.2 27 62.2 25 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64C74 58 73 52 72 46L67 48L66 40L60 46L57 37L52 45L47 37L44 46L38 39L36 48L30 43L29 52C28 57 27 60 25 64Z", "hair", "hairShade", 0.8f, null), L("M52 44Q52 36 50 30", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2L72 66.2L72 47.2C64 49.2 36 49.2 28 47.2L28 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64L72 64L72 45C64 47 36 47 28 45L28 64Z", "hair", "hairShade", 0.8f, null), L("M40 46V36", null, "hairShade", 1f, 0.7f), L("M50 47V35", null, "hairShade", 1f, 0.7f), L("M60 46V36", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2C73 60.2 73 52.2 72 47.2Q70 52.2 64 44.2Q57 52.2 50 43.2Q43 52.2 36 44.2Q31 52.2 28 47.2C27 52.2 27 60.2 25 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64C73 58 73 50 72 45Q70 50 64 42Q57 50 50 41Q43 50 36 42Q31 50 28 45C27 50 27 58 25 64Z", "hair", "hairShade", 0.8f, null), L("M50 19C47 11 53 9 50 3.5", null, "hair", 2.4f, null), L("M50 41Q50 34 51 28", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
    listOf(L("M25 66.2C20 54.2 20 32.2 34 24.2C40 21.2 45 20.2 50 20.2C55 20.2 60 21.2 66 24.2C80 32.2 80 54.2 75 66.2C74 58.2 72 50.2 70 44.2Q66 48.2 62 43.2Q58 48.2 54 42.2C52 48.2 48 53.2 42 54.2C36 55.2 31 52.2 29 49.2C27.5 56.2 27 61.2 25 66.2Z", "skinShade", null, null, 0.55f), L("M25 64C20 52 20 30 34 22C40 19 45 18 50 18C55 18 60 19 66 22C80 30 80 52 75 64C74 56 72 48 70 42Q66 46 62 41Q58 46 54 40C52 46 48 51 42 52C36 53 31 50 29 47C27.5 54 27 59 25 64Z", "hair", "hairShade", 0.8f, null), L("M54 41Q50 47 42 50", null, "hairShade", 1f, 0.7f), L("M62 42Q64 36 62 30", null, "hairShade", 1f, 0.7f), L("M31 32Q35 27 41 25", null, "hairLight", 2.4f, 0.85f), L("M59 25Q65 27 69 32", null, "hairLight", 2.4f, 0.85f)),
)

private fun accParts(): List<List<AnimeLayer>> = listOf(
    listOf(),
    listOf(L("M68 26C62 17 55 22 58 29C60 33 65 30 68 26Z", "acc", "accShade", 0.8f, null), L("M68 26C74 17 81 22 78 29C76 33 71 30 68 26Z", "acc", "accShade", 0.8f, null), L("M65.4 26a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z", "accShade", null, null, null)),
    listOf(L("M26 34L22 9L43 23Z", "hair", "hairShade", 0.8f, null), L("M74 34L78 9L57 23Z", "hair", "hairShade", 0.8f, null), L("M27.6 29.5L25.4 15L37.5 23.5Z", "blush", null, null, 0.75f), L("M72.4 29.5L74.6 15L62.5 23.5Z", "blush", null, null, 0.75f)),
    listOf(L("M27.5 31.9a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0Z", "acc", null, null, null), L("M30.45 34.04a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0Z", "acc", null, null, null), L("M29.32 37.51a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0Z", "acc", null, null, null), L("M25.68 37.51a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0Z", "acc", null, null, null), L("M24.55 34.04a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0Z", "acc", null, null, null), L("M28.2 35a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z", "gold", null, null, null)),
    listOf(L("M71 27.8L72.35 31.14L75.95 31.39L73.19 33.71L74.06 37.21L71 35.3L67.94 37.21L68.81 33.71L66.05 31.39L69.65 31.14Z", "gold", "accShade", 0.6f, null)),
    listOf(L("M32.6 57a7.4 6.9 0 1 0 14.8 0a7.4 6.9 0 1 0 -14.8 0Z", "white", "line", 1.3f, 0.18f), L("M52.6 57a7.4 6.9 0 1 0 14.8 0a7.4 6.9 0 1 0 -14.8 0Z", "white", "line", 1.3f, 0.18f), L("M47.4 56Q50 54.4 52.6 56", null, "line", 1.3f, null), L("M32.6 57a7.4 6.9 0 1 0 14.8 0a7.4 6.9 0 1 0 -14.8 0Z", null, "line", 1.3f, null), L("M52.6 57a7.4 6.9 0 1 0 14.8 0a7.4 6.9 0 1 0 -14.8 0Z", null, "line", 1.3f, null)),
    listOf(L("M20 52C17 20 83 20 80 52", null, "accShade", 3.4f, null), L("M17 46H21Q24 46 24 49V59Q24 62 21 62H17Q14 62 14 59V49Q14 46 17 46Z", "acc", "accShade", 0.8f, null), L("M79 46H83Q86 46 86 49V59Q86 62 83 62H79Q76 62 76 59V49Q76 46 79 46Z", "acc", "accShade", 0.8f, null)),
    listOf(L("M23.5 40C26 20 74 20 76.5 40", null, "acc", 3.2f, null)),
    listOf(L("M35 9a15 4 0 1 0 30 0a15 4 0 1 0 -30 0Z", null, "gold", 2.2f, null)),
    listOf(L("M50 18C50 14 50 12 50 9.5", null, "leaf", 1.4f, null), L("M50 10C44 3.5 39.5 7.5 41.5 10C43.5 12.5 47.5 11.5 50 10Z", "leaf", null, null, null), L("M50 10C56 3.5 60.5 7.5 58.5 10C56.5 12.5 52.5 11.5 50 10Z", "leaf", null, null, null)),
)
