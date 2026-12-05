package com.hengxin.aioa.proto

import com.hengxin.aioa.ui.probeUpdateNote
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/** 探针更新进度帧 (#206) 走 Frames.parse, 只有重启与失败给提示。 */
class ProbeUpdateFrameTest {
    @Test
    fun 下载进度帧解出阶段与文件数() {
        val f = assertIs<ServerFrame.ProbeUpdate>(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"download","done":3,"total":9}"""))
        assertEquals(ServerFrame.ProbeUpdate("nas", "download", 3, 9, null), f)
        assertNull(probeUpdateNote(f))
    }

    @Test
    fun 重启与失败各有一句提示() {
        val restart = assertIs<ServerFrame.ProbeUpdate>(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"restart"}"""))
        assertEquals("nas 新版已就绪, 正在重启", probeUpdateNote(restart))
        val error = assertIs<ServerFrame.ProbeUpdate>(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"error","err":"校验失败"}"""))
        assertEquals("nas 探针更新失败, 旧版继续在跑: 校验失败", probeUpdateNote(error))
    }

    @Test
    fun 缺主体的帧丢掉() {
        assertNull(Frames.parse("""{"t":"probe_update_status","stage":"restart"}"""))
    }
}
