package com.hengxin.aioa.ui.term

import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.ServerFrame
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 安卓终端 Docker 面板 (#206): 与探针 probe-docker.mjs 同一套 dk_* 帧, 这里用假探针在 send 里同步回包。 */
class TermDockerTest {
    private val got = mutableListOf<JSONObject>()
    private lateinit var dk: TermDocker
    private fun reply(o: JSONObject) = dk.onFrame(o)
    private fun res(req: JSONObject) = JSONObject().put("t", "dk_res").put("id", req.getString("id"))

    private val web = JSONObject()
        .put("id", "abc123").put("name", "web-1").put("image", "nginx:1.27").put("state", "running").put("status", "Up 3 hours").put("created", 1)
        .put("project", "site").put("service", "web")
        .put("ports", JSONArray().put(JSONObject().put("priv", 80).put("pub", 8080).put("ip", "0.0.0.0").put("type", "tcp")).put(JSONObject().put("priv", 443).put("type", "tcp")))
        .put("mounts", JSONArray().put(JSONObject().put("type", "bind").put("src", "/srv/www").put("dst", "/usr/share/nginx/html").put("rw", false)))

    @Test
    fun 列容器_端口挂载项目都解析() = runBlocking {
        dk = TermDocker { o -> got += o; reply(res(o).put("available", true).put("containers", JSONArray().put(web).put(JSONObject().put("name", "没有 id")))); true }
        val l = dk.list()
        assertEquals("dk_list", got.single().getString("t"))
        assertTrue(l.available)
        val c = l.containers.single()
        assertEquals("site", c.project)
        assertEquals(listOf("8080 → 80/tcp", "443/tcp"), c.ports.map(::portText))
        assertEquals(false, c.mounts.single().rw)
        assertNull(c.cmd)
    }

    @Test
    fun 没有Docker不算失败_其它错误抛出() = runBlocking {
        dk = TermDocker { o -> reply(res(o).put("available", false).put("err", "这台主机没有 Docker")); true }
        val l = dk.list()
        assertEquals(false, l.available)
        assertEquals("这台主机没有 Docker", l.err)
        dk = TermDocker { o -> reply(res(o).put("err", "没有这个容器")); true }
        assertEquals("没有这个容器", assertFailsWith<java.io.IOException> { dk.action("x", DkAction.STOP) }.message)
        dk = TermDocker { false }
        assertEquals(TXT_NOT_LIVE, assertFailsWith<java.io.IOException> { dk.list() }.message)
    }

    @Test
    fun 启停帧带容器与动作() = runBlocking {
        dk = TermDocker { o -> got += o; reply(res(o)); true }
        dk.action("abc123", DkAction.RESTART)
        assertEquals("abc123", got.single().getString("cid"))
        assertEquals("restart", got.single().getString("action"))
    }

    @Test
    fun 日志跟随_收块_取消发dk_cancel_断线结束() = runBlocking {
        dk = TermDocker { o -> got += o; if (o.getString("t") == "dk_logs") reply(res(o)); true }
        val out = StringBuilder()
        var end = ""
        val f = dk.logs("abc123", DK_LOG_TAIL, { out.append(String(it)) }) { end = it }
        val id = got.single().getString("id")
        assertEquals(DK_LOG_TAIL, got.single().getInt("tail"))
        reply(JSONObject().put("t", "dk_log").put("id", id).put("d", Base64.getEncoder().encodeToString("hello\n".toByteArray())))
        assertEquals("hello\n", out.toString())
        f.stop()
        assertEquals("dk_cancel", got.last().getString("t"))
        assertEquals(id, got.last().getString("id"))
        // 停了之后的块不再收, 再 stop 也不重复发
        reply(JSONObject().put("t", "dk_log").put("id", id).put("d", Base64.getEncoder().encodeToString("x".toByteArray())))
        f.stop()
        assertEquals("hello\n", out.toString())
        assertEquals(1, got.count { it.getString("t") == "dk_cancel" })
        assertEquals("", end)
        dk.logs("abc123", 10, {}) { end = it }
        dk.failAll("终端连接断开")
        assertEquals("终端连接断开", end)
    }

    @Test
    fun 帧解析与会话路由() {
        val o = JSONObject().put("t", "dk_res").put("sid", "s").put("id", "1")
        assertIs<ServerFrame.TermDocker>(Frames.parse(o.toString()))
        val sent = mutableListOf<JSONObject>()
        val hub = TermHub({ sent += JSONObject(it); true }, { _, _ -> }, { 0L }, { _, _ -> })
        // 会话没接上时不发 dk_* 帧
        assertEquals(TXT_NOT_LIVE, assertFailsWith<java.io.IOException> { runBlocking { hub.docker("s").list() } }.message)
        assertTrue(sent.none { it.getString("t").startsWith(DK_FRAME_PREFIX) })
    }

    @Test
    fun 进入容器的命令与Web一致() {
        assertEquals("docker exec -it web-1 sh -c 'command -v bash >/dev/null && exec bash || exec sh'\r", execCommand("web-1"))
    }
}
