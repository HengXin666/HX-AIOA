// 没设头像的兜底 (#757, 与 Web src/ui/kit/avatar.tsx AnimeFace 同名): 按种子组合出的二次元头像; 部件是协议 anime-face.json 生成的 AnimeFaceParts,
// 挑法逐位照抄协议 agent-face.ts 的 animePick (FNV-1a + mulberry32, 逐槽取模, 配色约束), 单测 AnimeFaceTest 对照协议生成的样例。
package com.hengxin.aioa.kit

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp

/** 兜底画法的切点 id (与协议 POINT_AVATAR_FALLBACK 同值): 插件的皮可整个替换或在上面再盖一层。 */
const val POINT_AVATAR_FALLBACK = "ui.avatar.fallback"

/** 二次元头像的测试标记。 */
const val ANIME_TAG = "kit-anime"

private const val VIEW = 100f
private const val MULBERRY = 0x6D2B79F5
private const val U32 = 0xFFFFFFFFL
private const val TONE = "tone"
private const val FNV_OFFSET = 0x811C9DC5.toInt()
private const val FNV_PRIME = 16777619
private const val HEX_RGB = 6
private const val OPAQUE = 0xFF000000L

/** 画好的一层: 颜色已换成色值, 路径已解析。 */
class AnimeInk(val path: Path, val fill: Color?, val stroke: Color?, val width: Float, val alpha: Float)

object AnimeFaces {
    /** FNV-1a 32 位, 与协议 fnv32 / mascotIndex 同一个哈希。 */
    fun fnv32(seed: String): Int {
        var h = FNV_OFFSET
        for (ch in seed) h = (h xor ch.code) * FNV_PRIME
        return h
    }

    /** 按种子挑部件, 按 AnimeFaceParts.slots 的顺序给下标; 与协议 animePick 一一对应。 */
    fun pick(seed: String): Map<String, Int> {
        var a = fnv32(seed)
        fun next(): Long {
            a += MULBERRY
            var t = (a xor (a ushr 15)) * (1 or a)
            t = (t + (t xor (t ushr 7)) * (61 or t)) xor t
            return (t xor (t ushr 14)).toLong() and U32
        }
        val p = HashMap<String, Int>()
        for (s in AnimeFaceParts.slots) p[s] = (next() % sizeOf(s)).toInt()
        val hairTone = AnimeFaceParts.hairPalette[p.getValue("hairColor")][TONE]
        p["bgColor"] = shift(p.getValue("bgColor"), sizeOf("bgColor")) { AnimeFaceParts.bgPalette[it][TONE] == hairTone }
        val bgTone = AnimeFaceParts.bgPalette[p.getValue("bgColor")][TONE]
        p["clothColor"] = shift(p.getValue("clothColor"), sizeOf("clothColor")) { AnimeFaceParts.clothPalette[it][TONE] == bgTone }
        p["accColor"] = shift(p.getValue("accColor"), sizeOf("accColor")) { AnimeFaceParts.accPalette[it][TONE] == hairTone }
        val back = p.getValue("back")
        p["acc"] = shift(p.getValue("acc"), sizeOf("acc")) { back in AnimeFaceParts.accAvoid[it].orEmpty() }
        return p
    }

    /** 一个种子的全部图层 (颜色是色值), 从下往上画; 与协议 animeFace 同序。 */
    fun layers(seed: String): List<AnimeLayer> {
        val k = pick(seed)
        val ink = HashMap(AnimeFaceParts.fixed)
        listOf(
            AnimeFaceParts.bgPalette[k.getValue("bgColor")], AnimeFaceParts.hairPalette[k.getValue("hairColor")], AnimeFaceParts.skinPalette[k.getValue("skin")],
            AnimeFaceParts.eyePalette[k.getValue("eyeColor")], AnimeFaceParts.clothPalette[k.getValue("clothColor")], AnimeFaceParts.accPalette[k.getValue("accColor")],
        ).forEach { ink.putAll(it) }
        val parts = listOf(
            listOf(AnimeLayer(AnimeFaceParts.BG, fill = "bg")), AnimeFaceParts.deco[k.getValue("deco")], AnimeFaceParts.back[k.getValue("back")], AnimeFaceParts.neck[0],
            AnimeFaceParts.cloth[k.getValue("cloth")], AnimeFaceParts.face[k.getValue("face")], AnimeFaceParts.blush[k.getValue("blush")], AnimeFaceParts.eyes[k.getValue("eyes")],
            AnimeFaceParts.mouth[k.getValue("mouth")], AnimeFaceParts.front[k.getValue("front")], AnimeFaceParts.acc[k.getValue("acc")],
        )
        return parts.flatten().map { l -> l.copy(fill = l.fill?.let { ink[it] ?: it }, stroke = l.stroke?.let { ink[it] ?: it }) }
    }

    /** 解析成能画的图层。 */
    fun inks(seed: String): List<AnimeInk> = layers(seed).map { l ->
        AnimeInk(PathParser().parsePathString(l.d).toPath(), l.fill?.let(::hex), l.stroke?.let(::hex), l.w ?: 1f, l.o ?: 1f)
    }

    private fun sizeOf(slot: String): Int = when (slot) {
        "deco" -> AnimeFaceParts.deco.size
        "back" -> AnimeFaceParts.back.size
        "cloth" -> AnimeFaceParts.cloth.size
        "clothColor" -> AnimeFaceParts.clothPalette.size
        "face" -> AnimeFaceParts.face.size
        "skin" -> AnimeFaceParts.skinPalette.size
        "blush" -> AnimeFaceParts.blush.size
        "eyes" -> AnimeFaceParts.eyes.size
        "eyeColor" -> AnimeFaceParts.eyePalette.size
        "mouth" -> AnimeFaceParts.mouth.size
        "front" -> AnimeFaceParts.front.size
        "hairColor" -> AnimeFaceParts.hairPalette.size
        "bgColor" -> AnimeFaceParts.bgPalette.size
        "acc" -> AnimeFaceParts.acc.size
        else -> AnimeFaceParts.accPalette.size
    }

    // 撞了就顺延到下一个, 一圈都撞就保持原样
    private fun shift(i: Int, n: Int, bad: (Int) -> Boolean): Int {
        var x = i
        var k = 0
        while (k < n && bad(x)) {
            x = (x + 1) % n
            k++
        }
        return x
    }

    private fun hex(v: String): Color = v.removePrefix("#").takeIf { it.length == HEX_RGB }?.toLongOrNull(16)?.let { Color(OPAQUE or it) } ?: Color.Black
}

/** 没设头像的兜底 (切点 ui.avatar.fallback): 圆形, 撑满 size; 同一个种子两端画得一样。 */
@Composable
fun AnimeFace(seed: String, size: Dp, modifier: Modifier = Modifier) {
    Point(POINT_AVATAR_FALLBACK) {
        val inks = remember(seed) { AnimeFaces.inks(seed) }
        Canvas(modifier.testTag(ANIME_TAG).size(size).clip(CircleShape)) {
            val s = this.size.minDimension / VIEW
            scale(s, s, pivot = Offset.Zero) {
                for (l in inks) {
                    l.fill?.let { drawPath(l.path, it, alpha = l.alpha) }
                    l.stroke?.let { drawPath(l.path, it, alpha = l.alpha, style = Stroke(width = l.width, cap = StrokeCap.Round, join = StrokeJoin.Round)) }
                }
            }
        }
    }
}
