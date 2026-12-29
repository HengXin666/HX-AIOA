package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 资源站一键更新全部探针 (#488, 对齐 Web core/probe-updates.ts): 帧的解码, 每台的阶段与整体进度, 完成与超时。 */
class ProbeUpdatesTest {
    private fun frame(s: String) = ProbeStatusDecode.decode(JSONObject(s))

    @Test
    fun decodesStagesLikeProtocol() {
        assertEquals(ProbeStatus("nas", UpdState.DOWNLOAD, 3, 9), frame("""{"t":"probe_update_status","subject":"nas","stage":"download","done":3,"total":9}"""))
        assertEquals(ProbeStatus("nas", UpdState.RESTART), frame("""{"subject":"nas","stage":"restart"}"""))
        assertEquals("校验失败", frame("""{"subject":"nas","stage":"error","err":"校验失败"}""")?.err)
        assertEquals(200, frame("""{"subject":"nas","stage":"error","err":"${"长".repeat(300)}"}""")?.err?.length)
    }

    @Test
    fun dropsBadFrames() {
        assertNull(frame("""{"stage":"restart"}"""))
        assertNull(frame("""{"subject":"nas","stage":"done"}"""))
        assertNull(frame("""{"subject":"${"x".repeat(65)}","stage":"restart"}"""))
        // 计数要成对, 且 done <= total, 不然只留阶段
        assertEquals(ProbeStatus("nas", UpdState.DOWNLOAD), frame("""{"subject":"nas","stage":"download","done":5,"total":2}"""))
        assertEquals(ProbeStatus("nas", UpdState.DOWNLOAD), frame("""{"subject":"nas","stage":"download","done":1.5,"total":2}"""))
    }

    @Test
    fun overallProgressFollowsStages() {
        var run = UpdRun.start(listOf("nas", "vps", "nas"), 0)
        assertEquals(listOf("nas", "vps"), run.items.map { it.subject })
        assertEquals(5, run.percent)
        assertEquals("正在更新探针 0/2", run.title)
        run = run.onStatus(ProbeStatus("nas", UpdState.DOWNLOAD, 3, 6))
        assertEquals("下载 3/6", run.items[0].text)
        assertEquals(20, run.percent)
        run = run.onStatus(ProbeStatus("nas", UpdState.RESTART)).onStatus(ProbeStatus("other", UpdState.ERROR, err = "x"))
        assertEquals("自检通过, 重启中", run.items[0].text)
        assertEquals(43, run.percent)
        assertTrue(run.updating("nas"))
    }

    @Test
    fun doneWhenNewVersionIsBackAndFailsAfterTimeout() {
        val hosts = mapOf("nas" to ProbeHost("nas", true, PROBE_VERSION), "vps" to ProbeHost("vps", true, PROBE_VERSION - 1))
        var run = UpdRun.start(listOf("nas", "vps"), 0).check(hosts, 1_000)
        assertEquals(listOf(UpdState.DONE, UpdState.SENDING), run.items.map { it.state })
        run = run.check(hosts, PROBE_UPDATE_TIMEOUT_MS + 1)
        assertEquals(UpdState.ERROR, run.items[1].state)
        assertEquals("失败: $TXT_UPDATE_TIMEOUT", run.items[1].text)
        assertTrue(run.over)
        assertEquals("探针更新完成: 1 台成功, 1 台失败", run.title)
        assertEquals(100, run.percent)
        // 完成后再来的阶段不改它
        assertEquals(UpdState.DONE, run.onStatus(ProbeStatus("nas", UpdState.ERROR, err = "迟到")).items[0].state)
    }

    @Test
    fun retryResendsOnlyFailedHosts() {
        val run = UpdRun.start(listOf("nas", "vps"), 0).sendFailed("vps", "HTTP 502").check(mapOf("nas" to ProbeHost("nas", true, PROBE_VERSION)), 10)
        assertEquals("失败: HTTP 502", run.items[1].text)
        val (again, subjects) = run.retryFailed(50)
        assertEquals(listOf("vps"), subjects)
        assertEquals(listOf(UpdState.DONE, UpdState.SENDING), again.items.map { it.state })
        assertEquals(50, again.items[1].at)
        assertNull(again.items[1].err)
    }

    @Test
    fun offerTitleIsSumOfNamedGroups() {
        val hosts = listOf(
            ProbeHost("nas", true, PROBE_VERSION - 2, label = "NAS-01"), ProbeHost("vps", true, PROBE_VERSION - 1),
            ProbeHost("gpu", false, PROBE_VERSION - 1), ProbeHost("ok", true, PROBE_VERSION), ProbeHost("pi", true, null, legacy = true),
        )
        val o = UpdOffer.of(hosts)!!
        assertEquals(listOf("nas", "vps"), o.ready.map { it.subject })
        assertEquals("4 台主机的探针有新版本 v$PROBE_VERSION", o.title)
        assertEquals(listOf("2 台可一键更新: NAS-01, VPS", "1 台离线, 上线后再更新: GPU", "1 台是早期探针, 要到机器上手动更新: PI"), o.lines)
        assertEquals("PI", o.legacyNames)
        assertEquals("1 台主机的探针有新版本 v$PROBE_VERSION", UpdOffer.of(listOf(ProbeHost("pi", true, null, legacy = true)))!!.title)
        assertNull(UpdOffer.of(listOf(ProbeHost("vps", true, PROBE_VERSION))))
    }

    @Test
    fun hostMarkNamesOldAndLegacyProbes() {
        assertEquals("v${PROBE_VERSION - 2} 可更新", ProbeHost("nas", true, PROBE_VERSION - 2).mark)
        assertEquals("旧版探针", ProbeHost("pi", true, null, legacy = true).mark)
        assertNull(ProbeHost("ok", true, PROBE_VERSION).mark)
        assertEquals("v$PROBE_VERSION", ProbeHost("ok", true, PROBE_VERSION).version)
        assertNull(ProbeHost("nas", true, PROBE_VERSION - 2).version)
        assertEquals("NAS-01", hostLabel("nas-01", "s1"))
    }

    @Test
    fun hiddenRunReappearsWhenItEnds() {
        val run = UpdRun.start(listOf("nas"), 0)
        val over = run.check(mapOf("nas" to ProbeHost("nas", true, PROBE_VERSION)), 1)
        assertNotEquals(run.key, over.key)
    }

    @Test
    fun constantsMatchProtocol() {
        val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
        val index = File(root, "protocol/src/index.ts").readText()
        assertTrue("export const PROBE_VERSION = $PROBE_VERSION;" in index, "PROBE_VERSION 与协议不一致")
        val upd = File(root, "protocol/src/v1/probe-update.ts").readText()
        assertTrue("PROBE_UPDATE_TIMEOUT_MS = 120_000" in upd && PROBE_UPDATE_TIMEOUT_MS == 120_000L)
        assertTrue("""["download", "restart", "error"]""" in upd)
        val web = File(root, "client/web/src/core/probes.ts").readText()
        assertTrue("const AGENT_UA = \"hx-aioa-agent/1\";" in web && "const INSTALL_PATH = \"/install.sh\";" in web)
        assertEquals("curl -fsSL -A hx-aioa-agent/1 https://oa.example/install.sh | sh", reinstallCommand("https://oa.example/"))
    }
}
