package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// 聚合卡片 (#685): 解码照协议 parseMsgCard, 与 Web 读同一份样例
private val FX = JSONArray(File("../../../protocol/fixtures/msg-card/cards.json").readText())
// 回合卡 (#687): 服务端单测 turn-card.test.ts 由协议 turnApply 生成的样例
private val TURNS = JSONArray(File("../../../protocol/fixtures/msg-card/turns.json").readText())
private fun turn(name: String) = (0 until TURNS.length()).map(TURNS::getJSONObject).first { it.getString("name") == name }.let { MsgCards.parse(it.getJSONObject("card"))!! }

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
    fun 回合卡读出显示模型_部件按网关顺序() {
        val going = turn("going")
        val face = going.face!!
        assertEquals("工作中", face.label)
        assertEquals("primary", face.tone)
        assertEquals("正在执行 generate_image", face.live, "上游此刻在做什么 (#712)")
        assertEquals(1201L, face.src)
        assertTrue(face.upd != null && face.liveAt != null && going.parts.all { it.t.at != null }, "每段与卡头带时间 (#712)")
        assertEquals(listOf("文字" to "1 段", "图片" to "2 张"), face.facts)
        assertEquals(listOf("Md", "Media"), going.parts.map { it::class.simpleName }, "首段在图片前, 两张带说明的图在同一组")
        val pics = (going.parts[1] as MsgCardPart.Media).media
        assertEquals(MsgCardFile("p1", "nas3-dsm.jpg", 204373L, "image/jpeg"), pics[0].file)
        assertEquals("a1", pics[0].id)
        assertEquals(listOf("群晖 DSM 7 桌面", "飞牛 fnOS 桌面"), pics.map { it.caption }, "图前一行说明收进图里")
        assertTrue(pics[1].wait, "还在取的附件带 wait")
        val done = turn("done")
        assertEquals("已停下 · 网关说已结束", done.face!!.label)
        assertNull(done.face!!.live)
        assertEquals("用时" to "2 分", done.face!!.facts.last())
        assertTrue(done.parts.any { it is MsgCardPart.Md && it.fold }, "长结论默认折叠")
        assertEquals("danger", turn("error").face!!.tone)
        assertNull(MsgCards.parse(FX.getJSONObject(0).getJSONObject("card"))!!.face, "旧卡没有 face")
    }

    @Test
    fun 附件切段_连着的图一段_文件各自一段() {
        val img = { n: String -> MsgCardMedia(MsgCards.IMAGE, n) }
        val file = { n: String -> MsgCardMedia("file", n) }
        val runs = MsgCards.runs(listOf(img("a"), img("b"), file("f"), img("c"), file("g"), file("h")))
        assertEquals(listOf(listOf("a", "b"), listOf("f"), listOf("c"), listOf("g"), listOf("h")), runs.map { r -> r.map { it.name } })
        val done = (turn("done").parts.last() as MsgCardPart.Media).media
        assertEquals(listOf(4, 1), MsgCards.runs(done).map { it.size }, "完成卡: 四张图一组宫格, 一个文件")
    }

    @Test
    fun 文件大小_两端同一套写法() {
        assertEquals(listOf("512 B", "1.5 KB", "1.1 MB", "2.00 GB"), listOf(512L, 1536L, 1_204_224L, 2L * 1024 * 1024 * 1024).map(::fileSizeText))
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

    @Test
    fun 卡上时间同协议_1小时内相对_更久钟点_改过写更新() {
        val zone = java.time.ZoneId.of("Asia/Shanghai")
        val at = java.time.ZonedDateTime.of(2026, 12, 15, 21, 46, 0, 0, zone).toInstant().toEpochMilli()
        assertEquals("刚刚", MsgCards.timeText(at, at + 30_000, zone))
        assertEquals("5 分钟前", MsgCards.timeText(at, at + 5 * 60_000, zone))
        assertEquals("21:46", MsgCards.timeText(at, at + 2 * 3_600_000, zone))
        assertEquals("12/15 21:46", MsgCards.timeText(at, at + 30 * 3_600_000, zone))
        assertEquals("21:46 · 更新 刚刚", MsgCards.partTime(MsgCardTimes(at, at + 2 * 3_600_000), at + 2 * 3_600_000 + 1, zone))
        assertEquals("刚刚", MsgCards.partTime(MsgCardTimes(at, at + 1000), at + 2000, zone), "写法一样不重复")
    }

    @Test
    fun 卡尾小字同协议_丢认不出的_最多8条() {
        val items = (1..10).joinToString(",") { """{"at":$it,"text":"t$it","tone":"${if (it == 10) "danger" else "x"}"}""" }
        val c = MsgCards.parse(JSONObject("""{"state":"done","parts":[],"tail":[{"at":"bad","text":"x"},{"at":5,"text":""},$items]}"""))!!
        assertEquals((3..10).map { "t$it" }, c.tail.map { it.text })
        assertEquals("danger", c.tail.last().tone)
        assertNull(c.tail.first().tone, "认不出的语气不留")
        assertEquals(emptyList(), MsgCards.parse(JSONObject("""{"state":"done","parts":[]}"""))!!.tail)
    }

    @Test
    fun Multica收起的过程一行_按种类数() {
        val parts = listOf(MsgCardPart.Md("a"), MsgCardPart.Steps(listOf(MsgCardStep("x", "done"), MsgCardStep("y", "done"))), MsgCardPart.Note(false, "n"))
        assertEquals("回复 1 段 · 操作 2 步 · 提示", MsgCards.turnFoldSummary(parts), "同 Web msg-card.check 的样例")
        assertEquals("附件", MsgCards.turnFoldSummary(listOf(MsgCardPart.Media(emptyList()))))
        assertEquals("", MsgCards.turnFoldSummary(emptyList()))
    }

    @Test
    fun 回合卡读出看对话的会话_缺字段当没盖() {
        val face = """{"title":"t","state":{"label":"已回复","tone":"success"},"series":1,"at":1,"facts":[],"conv":{"grant":"ctx_a","gateway":"gw1","accountId":"acc1","projectId":"p1"}}"""
        val card = MsgCards.parse(JSONObject("""{"state":"done","parts":[],"face":$face}"""))!!
        assertEquals(MsgCardConv("ctx_a", "gw1", "acc1", "p1"), card.face!!.conv)
        val bare = MsgCards.parse(JSONObject("""{"state":"done","parts":[],"face":${face.replace("\"accountId\":\"acc1\",", "")}}"""))!!
        assertNull(bare.face!!.conv)
        // 旧卡没有 conv: 不出 看对话
        assertNull(turn("going").face!!.conv)
    }

    @Test
    fun 看对话定位到这一回合送进的那句_同Web自测() {
        val at = 100_000L
        fun r(id: String, ts: Long, mine: Boolean = false) = Triple(id, ts, mine)
        val rows = listOf(r("q1", 10_000, true), r("a1", 20_000), r("q2", 90_000, true), r("a2", at), r("q3", 300_000, true), r("a3", 310_000))
        assertEquals(TurnFocus.Row("q2"), MsgCards.turnFocus(rows, at, true), "开卡之前最后一条我送进的, 不是之后的下一回合")
        assertEquals(TurnFocus.Row("q2"), MsgCards.turnFocus(listOf(r("q2", at + MsgCards.TURN_FOCUS_SLACK_MS, true)), at, false), "落库略晚于开卡也算")
        assertEquals(TurnFocus.Older, MsgCards.turnFocus(listOf(r("q3", 300_000, true), r("a3", 310_000)), at, true), "都晚于这一回合, 还能翻就翻")
        assertEquals(TurnFocus.None, MsgCards.turnFocus(listOf(r("q3", 300_000, true)), at, false), "翻到头没有: 停在底部")
        assertEquals(TurnFocus.None, MsgCards.turnFocus(listOf(r("a0", 50_000)), at, false), "只有 Agent 的回复不算起点")
        assertEquals(TurnFocus.Older, MsgCards.turnFocus(emptyList(), at, true), "空页还能翻就翻")
    }
}
