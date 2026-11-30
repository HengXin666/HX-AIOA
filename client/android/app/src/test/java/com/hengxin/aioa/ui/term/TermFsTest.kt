package com.hengxin.aioa.ui.term

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.Base64
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** 安卓终端文件侧栏 (#206): 与探针 probe-fs.mjs 同一套 fs_* 帧, 这里用假探针在 send 里同步回包。 */
class TermFsTest {
    private val got = mutableListOf<JSONObject>()
    private lateinit var fs: TermFs
    private fun reply(o: JSONObject) = fs.onFrame(o)
    private fun res(req: JSONObject) = JSONObject().put("t", "fs_res").put("id", req.getString("id"))

    @Test
    fun 列目录_目录在前按名字排() = runBlocking {
        fs = TermFs { o ->
            got += o
            val e = JSONArray().put(JSONObject().put("n", "b.txt").put("s", 3).put("m", 1)).put(JSONObject().put("n", "src").put("d", true).put("s", 0).put("m", 1))
            reply(res(o).put("path", "/home/hx").put("home", "/home/hx").put("entries", e))
            true
        }
        val l = fs.list(null)
        assertEquals("/home/hx", l.path)
        assertEquals(listOf("src", "b.txt"), l.entries.map { it.name })
        assertEquals(false, got.single().has("path"))
    }

    @Test
    fun 出错回包抛出原因_未连接直接失败() = runBlocking {
        fs = TermFs { o -> reply(res(o).put("err", "没有权限")); true }
        assertEquals("没有权限", assertFailsWith<java.io.IOException> { fs.rm("/x") }.message)
        fs = TermFs { false }
        assertEquals(TXT_NOT_LIVE, assertFailsWith<java.io.IOException> { fs.list("/") }.message)
    }

    @Test
    fun 下载按块收并回ack() = runBlocking {
        val body = "hello world".toByteArray()
        fs = TermFs { o ->
            got += o
            if (o.getString("t") == "fs_read") {
                reply(res(o).put("size", body.size).put("name", "a.txt"))
                val id = o.getString("id")
                reply(JSONObject().put("t", "fs_data").put("id", id).put("off", 0).put("d", Base64.getEncoder().encodeToString(body.copyOfRange(0, 5))))
                reply(JSONObject().put("t", "fs_data").put("id", id).put("off", 5).put("d", Base64.getEncoder().encodeToString(body.copyOfRange(5, body.size))))
                reply(JSONObject().put("t", "fs_done").put("id", id))
            }
            true
        }
        val out = ByteArrayOutputStream()
        assertEquals("a.txt", fs.download("/a.txt", false, out) { _, _ -> })
        assertContentEquals(body, out.toByteArray())
        assertEquals(listOf(5L, 11L), got.filter { it.getString("t") == "fs_ack" }.map { it.getLong("off") })
    }

    @Test
    fun 上传按窗口发并等ack_最后fs_done() = runBlocking {
        val body = ByteArray(100 * 1024) { (it % 251).toByte() }
        val recv = ByteArrayOutputStream()
        fs = TermFs { o ->
            got += o
            when (o.getString("t")) {
                "fs_write" -> reply(res(o).put("off", 0))
                "fs_data" -> {
                    val b = Base64.getDecoder().decode(o.getString("d"))
                    recv.write(b)
                    reply(JSONObject().put("t", "fs_ack").put("id", o.getString("id")).put("off", o.getLong("off") + b.size))
                }
                "fs_done" -> reply(res(o))
            }
            true
        }
        fs.upload("/up.bin", body.size.toLong(), ByteArrayInputStream(body)) { _, _ -> }
        assertContentEquals(body, recv.toByteArray())
        assertEquals("fs_done", got.last().getString("t"))
        assertEquals(true, got.first().getBoolean("fresh"))
    }
}
