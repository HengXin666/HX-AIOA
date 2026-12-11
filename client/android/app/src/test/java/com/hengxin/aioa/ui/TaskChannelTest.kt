package com.hengxin.aioa.ui

import com.hengxin.aioa.proto.Frames
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 任务归群 (G11): 总览快照与 task 帧里的任务自带 channel, 不靠事件也能挂进群。 */
class TaskChannelTest {
    private fun feed() = FeedState(send = { true })

    private fun task(id: String, channel: String?) =
        """{"id":"$id","agent":"dev","title":"任务 $id","state":"waiting","created":1,"updated":2${channel?.let { ""","channel":"$it"""" } ?: ""}}"""

    @Test
    fun 总览快照里的任务按自带的群记下() {
        val f = feed()
        f.onFrame(Frames.parse("""{"t":"overview","overview":{"layers":{},"tasks":[${task("a", "g1")},${task("b", null)}],"generatedAt":3}}""")!!)
        assertEquals("g1", f.taskChannel["a"])
        assertNull(f.taskChannel["b"])
        assertEquals("g1", f.tasks["a"]?.channel)
    }

    @Test
    fun task帧带群时也记下() {
        val f = feed()
        f.onFrame(Frames.parse("""{"t":"task","task":${task("c", "g2")}}""")!!)
        assertEquals("g2", f.taskChannel["c"])
    }
}
