package com.hengxin.aioa.proto

import com.hengxin.aioa.ui.probeUpdateNote
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/** 探针更新进度帧 (#206 #488) 走 Frames.parse, 只有重启与失败给提示; 阶段与整体进度的单测在 :ui 桌面的 ProbeUpdatesTest。 */
class ProbeUpdateFrameTest {
    @Test
    fun 下载进度帧解出阶段与文件数() {
        val f = assertIs<ServerFrame.ProbeUpdate>(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"download","done":3,"total":9}"""))
        assertEquals(ProbeStatus("nas", UpdState.DOWNLOAD, 3, 9), f.status)
        assertNull(probeUpdateNote(f.status, "NAS"))
    }

    @Test
    fun 重启与失败各有一句提示() {
        val restart = assertIs<ServerFrame.ProbeUpdate>(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"restart"}"""))
        assertEquals("NAS 新版已就绪, 正在重启", probeUpdateNote(restart.status, "NAS"))
        val error = assertIs<ServerFrame.ProbeUpdate>(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"error","err":"校验失败"}"""))
        assertEquals("NAS 探针更新失败, 旧版继续在跑: 校验失败", probeUpdateNote(error.status, "NAS"))
    }

    @Test
    fun 缺主体或阶段不认的帧丢掉() {
        assertNull(Frames.parse("""{"t":"probe_update_status","stage":"restart"}"""))
        assertNull(Frames.parse("""{"t":"probe_update_status","subject":"nas","stage":"done"}"""))
    }
}
