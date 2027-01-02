package com.hengxin.aioa.ui.settings

import org.json.JSONObject
import java.util.TimeZone
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

// 额度走势卡的口径 (#2478 之后): 大数字是 %, 走势与按住读数曾是原始累计次数, 读出 "5000%" / "5k%"; 时刻轴写 起点 / 现在 / 明天重置, 线却只画到现在。
class CfFaceTest {
    private val tl by lazy { timeline(JSONObject(javaClass.getResource("/cf/timeline.json")!!.readText()).getJSONObject("timeline"))!! }
    private fun face(label: String) = cfFace(tl.series.first { it.label == label }, tl)

    @BeforeTest fun zone() = TimeZone.setDefault(TimeZone.getTimeZone("Asia/Shanghai"))

    @Test
    fun 有额度时走势与读数都是百分比() {
        val f = face("DO 请求")
        assertEquals("%", f.unit)
        assertEquals("16.8", f.value)
        // 最后一格就是大数字那个数, 按住读到的与大数字同一口径
        assertEquals(f.value, f.fmt(f.values.last()))
        assertTrue(f.values.all { it in 0f..100f }, "${f.values}")
        assertEquals(listOf("已用" to "16.8k 次", "额度" to "100k 次"), f.side)
    }

    @Test
    fun 时长按额度折成百分比() {
        val f = face("DO 时长")
        assertEquals("6.0", f.value)
        assertEquals("%", f.unit)
        assertEquals("已用" to "774 GB-s", f.side.first())
    }

    @Test
    fun 没额度时用原单位缩写() {
        val f = face("D1 查询")
        assertEquals("619", f.value)
        assertEquals("次", f.unit)
        assertEquals("1.2k", f.fmt(1_234f))
        assertTrue(f.side.isEmpty())
    }

    @Test
    fun 存量字节折成一个量级() {
        val f = face("D1 存储")
        assertEquals("%", f.unit)
        assertEquals("已用" to "74.7 MB", f.side.first())
    }

    @Test
    fun 累计读数写格末时刻轴到现在为止() {
        val f = face("DO 请求")
        // 第 0 格 08:00-09:00 (北京时间), 累计到 09:00
        assertEquals("09:00", f.at(0))
        assertEquals("现在", f.at(f.values.lastIndex))
        assertEquals(listOf("09:00", "12:00", "现在"), f.axis)
    }

    @Test
    fun 取不到的项不写假的零() {
        val f = face("DO 存储")
        assertEquals("-", f.value)
        assertEquals("", f.unit)
    }
}
