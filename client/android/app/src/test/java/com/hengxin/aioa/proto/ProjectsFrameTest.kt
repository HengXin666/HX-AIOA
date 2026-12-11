package com.hengxin.aioa.proto

import com.hengxin.aioa.ui.chat.parseChat
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/** projects 帧走 Frames.parse, 群资料带 notify (#259 D1)。 */
class ProjectsFrameTest {
    @Test
    fun projects帧解出整份与增量() {
        val full = assertIs<ServerFrame.Projects>(Frames.parse("""{"t":"projects","full":{"workspaces":[],"projects":[],"stars":[{"k":"chat","id":"1001"}]}}"""))
        assertEquals(listOf(StarRef(StarKind.CHAT, "1001")), assertIs<ProjectsFrame.Full>(full.frame).view.stars)
        assertEquals(1, full.full?.getJSONArray("stars")?.length())
        val delta = assertIs<ServerFrame.Projects>(Frames.parse("""{"t":"projects","remove":{"projects":["j:p"]}}"""))
        assertEquals(listOf("j:p"), assertIs<ProjectsFrame.Delta>(delta.frame).removeProjects)
        assertNull(delta.full)
    }

    @Test
    fun 群资料的notify() {
        assertEquals(NotifyMode.ALL, parseChat(JSONObject("""{"channel":"1001","notify":"all"}"""))?.notify)
        assertEquals(NotifyMode.MUTE, parseChat(JSONObject("""{"channel":"1001","notify":"mute"}"""))?.notify)
        assertNull(parseChat(JSONObject("""{"channel":"1001"}"""))?.notify)
    }
}
