package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.LucidePaths
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 与 Web 读同一份样例 (#859, 协议 senderLook, server/test/sender-look.test.ts); 群与工作区 / 项目 / 域的样例归 kit PlaceKind, 这里跳过
private val CASES = JSONArray(File("../../../protocol/fixtures/sender-look/cases.json").readText())

private fun JSONObject.str(k: String): String? = if (has(k) && !isNull(k)) getString(k) else null

class SenderLookTest {
    @Test
    fun 同一份样例同输入同输出() {
        for (i in 0 until CASES.length()) {
            val c = CASES.getJSONObject(i)
            val input = c.getJSONObject("in")
            if (input.has("place")) continue
            val got = SenderLook.of(
                LucidePaths.all::containsKey, input.str("sid"), input.str("icon"), input.str("type"), input.str("channel"),
                input.str("image"), input.str("brand"), input.optBoolean("agent"), input.str("seed"),
            )
            val out = c.getJSONObject("out")
            assertEquals(SenderLook.Look(out.getString("kind"), out.str("glyph"), out.str("image"), out.str("brand"), out.str("seed")), got, c.getString("name"))
        }
    }

    @Test
    fun 兜底表的图形本端都画得出_不用机器人() {
        val all = SenderLook.GLYPH.values + SenderLook.PREFIX.map { it.second } + SenderLook.TYPE.values + SenderLook.CHANNEL.values
        all.forEach { assertTrue(it in LucidePaths.all, "LucideIcons.kt 缺 $it") }
        assertTrue("bot" !in all)
    }
}
