package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// 聚合卡片 (#685): 解码照协议 parseMsgCard, 与 Web 读同一份样例
private val FX = JSONArray(File("../../../protocol/fixtures/msg-card/cards.json").readText())

class MsgCardTest {
    @Test
    fun 样例按顺序解出每一段() {
        val done = MsgCards.parse(FX.getJSONObject(0).getJSONObject("card"))!!
        assertEquals("done", done.state)
        assertEquals(listOf("Md", "Steps", "Md", "Media"), done.parts.map { it::class.simpleName })
        val media = (done.parts[3] as MsgCardPart.Media).media
        assertEquals(listOf(true, false), media.map { it.image })
        assertEquals(182044L, media[1].size)
        val steps = (done.parts[1] as MsgCardPart.Steps).steps
        assertEquals("3 步操作", MsgCards.stepsTitle(steps))
        assertNull(MsgCards.stepsSummary(steps))
        val going = MsgCards.parse(FX.getJSONObject(1).getJSONObject("card"))!!
        assertEquals("1 步进行中", MsgCards.stepsSummary((going.parts[1] as MsgCardPart.Steps).steps))
    }

    @Test
    fun 认不出的部件丢掉_形状不对给空() {
        val c = MsgCards.parse(JSONObject("""{"state":"error","parts":[{"type":"x"},{"type":"media","media":[{"kind":"image","url":"//evil"},{"kind":"file","name":"a.txt"}]},{"type":"note","tone":"danger","text":"出错了"},{"type":"steps","steps":[{"name":"t","status":"weird"}]}]}"""))!!
        assertEquals(listOf(MsgCardMedia("file", "a.txt")), (c.parts[0] as MsgCardPart.Media).media)
        assertEquals(MsgCardPart.Note(true, "出错了"), c.parts[1])
        assertEquals("done", (c.parts[2] as MsgCardPart.Steps).steps[0].status)
        assertNull(MsgCards.parse(JSONObject("""{"state":"nope","parts":[]}""")))
        assertNull(MsgCards.parse(null))
    }
}
