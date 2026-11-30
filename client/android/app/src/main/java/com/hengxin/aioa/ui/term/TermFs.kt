package com.hengxin.aioa.ui.term

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.Base64

// 与 protocol/src/v1/term-fs.ts 同值: 每块原始字节, 发方未确认最多几块
private const val FS_CHUNK = 32 * 1024
private const val FS_WINDOW = 8
private const val REQ_TIMEOUT_MS = 20_000L
// 传输途中多久没有任何回包算断了
private const val IDLE_TIMEOUT_MS = 60_000L
private const val KEY_T = "t"
private const val KEY_ID = "id"
private const val KEY_OFF = "off"
private const val KEY_PATH = "path"
private const val KEY_ERR = "err"
const val TXT_NOT_LIVE = "终端未连接"

data class FsEntry(val name: String, val dir: Boolean, val link: Boolean, val size: Long, val mtime: Long)
data class FsListing(val path: String, val home: String, val entries: List<FsEntry>, val more: Boolean)

/**
 * 一个终端会话上的文件操作 (#206, 与 Web 的 term/fs.ts, term/transfers.ts 同一套 fs_* 帧):
 * 请求按 id 配对 fs_res; 下载收 fs_data 回 fs_ack, 上传发 fs_data 等 fs_ack, 未确认不超过 FS_WINDOW 块。
 * 都在主线程 (帧从主线程来), 用协程等。断线时进行中的都失败, 由用户重试 (上传从已写的 .hxpart 续传)。
 */
class TermFs(private val send: (JSONObject) -> Boolean) {
    private val pending = mutableMapOf<String, CompletableDeferred<JSONObject>>()
    private val streams = mutableMapOf<String, Channel<JSONObject>>()
    private var n = 0

    private fun newId() = "a${System.currentTimeMillis().toString(36)}${(n++).toString(36)}"

    fun onFrame(o: JSONObject) {
        val id = o.optString(KEY_ID)
        if (o.optString(KEY_T) == "fs_res") {
            val d = pending.remove(id)
            if (d != null) {
                d.complete(o)
                return
            }
        }
        streams[id]?.trySend(o)
    }

    /** 断线: 进行中的请求与传输都失败。 */
    fun failAll(why: String) {
        pending.values.forEach { it.completeExceptionally(IOException(why)) }
        pending.clear()
        streams.values.forEach { it.close(IOException(why)) }
        streams.clear()
    }

    private suspend fun req(body: JSONObject, id: String = newId()): JSONObject {
        val d = CompletableDeferred<JSONObject>()
        pending[id] = d
        if (!send(body.put(KEY_ID, id))) {
            pending.remove(id)
            throw IOException(TXT_NOT_LIVE)
        }
        val r = try {
            withTimeout(REQ_TIMEOUT_MS) { d.await() }
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
            pending.remove(id)
            throw IOException("主机没有响应")
        }
        r.optString(KEY_ERR).takeIf { it.isNotEmpty() }?.let { throw IOException(it) }
        return r
    }

    suspend fun list(path: String? = null): FsListing {
        val body = JSONObject().put(KEY_T, "fs_list")
        if (!path.isNullOrEmpty()) body.put(KEY_PATH, path)
        val r = req(body)
        val arr = r.optJSONArray("entries")
        val entries = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
            arr!!.optJSONObject(i)?.let { e -> FsEntry(e.optString("n"), e.optBoolean("d"), e.optBoolean("l"), e.optLong("s"), e.optLong("m")) }
        }.sortedWith(compareBy({ !it.dir }, { it.name.lowercase() }))
        return FsListing(r.optString(KEY_PATH, path.orEmpty()), r.optString("home"), entries, r.optBoolean("more"))
    }

    suspend fun mkdir(path: String) = req(JSONObject().put(KEY_T, "fs_mkdir").put(KEY_PATH, path)).let {}
    suspend fun rename(path: String, to: String) = req(JSONObject().put(KEY_T, "fs_rename").put(KEY_PATH, path).put("to", to)).let {}
    suspend fun rm(path: String) = req(JSONObject().put(KEY_T, "fs_rm").put(KEY_PATH, path)).let {}

    /** 下载: 文件或 (tar 为真) 打包的目录写进 out; progress(已收, 总数, 总数未知时为 -1)。返回探针给的文件名。 */
    suspend fun download(path: String, tar: Boolean, out: OutputStream, progress: (Long, Long) -> Unit): String {
        val id = newId()
        val ch = Channel<JSONObject>(Channel.UNLIMITED)
        streams[id] = ch
        try {
            val body = JSONObject().put(KEY_T, "fs_read").put(KEY_PATH, path)
            if (tar) body.put("tar", true) else body.put(KEY_OFF, 0)
            val res = req(body, id)
            val total = res.optLong("size", -1)
            var got = 0L
            progress(got, total)
            while (true) {
                val f = withTimeout(IDLE_TIMEOUT_MS) { ch.receive() }
                when (f.optString(KEY_T)) {
                    "fs_data" -> if (f.optLong(KEY_OFF) == got) {
                        val b = Base64.getDecoder().decode(f.optString("d"))
                        out.write(b)
                        got += b.size
                        send(JSONObject().put(KEY_T, "fs_ack").put(KEY_ID, id).put(KEY_OFF, got))
                        progress(got, total)
                    }
                    "fs_done" -> return res.optString("name").ifEmpty { path.substringAfterLast('/') }
                    "fs_cancel" -> throw IOException(f.optString("reason").ifEmpty { "对方取消" })
                }
            }
        } finally {
            streams.remove(id)
        }
    }

    /** 上传 size 字节到 path (主机上先写 .hxpart, 完成后改名)。 */
    suspend fun upload(path: String, size: Long, input: InputStream, progress: (Long, Long) -> Unit) {
        val id = newId()
        val ch = Channel<JSONObject>(Channel.UNLIMITED)
        streams[id] = ch
        try {
            req(JSONObject().put(KEY_T, "fs_write").put(KEY_PATH, path).put("size", size).put("fresh", true), id)
            var sent = 0L
            var acked = 0L
            val buf = ByteArray(FS_CHUNK)
            progress(0, size)
            while (acked < size) {
                while (sent < size && sent - acked < FS_CHUNK.toLong() * FS_WINDOW) {
                    val k = input.read(buf, 0, minOf(FS_CHUNK.toLong(), size - sent).toInt())
                    if (k <= 0) throw IOException("读本地文件出错")
                    val d = Base64.getEncoder().encodeToString(buf.copyOf(k))
                    if (!send(JSONObject().put(KEY_T, "fs_data").put(KEY_ID, id).put(KEY_OFF, sent).put("d", d))) throw IOException(TXT_NOT_LIVE)
                    sent += k
                }
                val f = withTimeout(IDLE_TIMEOUT_MS) { ch.receive() }
                when (f.optString(KEY_T)) {
                    "fs_ack" -> acked = maxOf(acked, f.optLong(KEY_OFF))
                    "fs_cancel" -> throw IOException(f.optString("reason").ifEmpty { "对方取消" })
                }
                progress(acked, size)
            }
            req(JSONObject().put(KEY_T, "fs_done"), id)
        } finally {
            streams.remove(id)
        }
    }
}

fun joinPath(dir: String, name: String) = if (dir.endsWith("/")) "$dir$name" else "$dir/$name"
fun parentOf(p: String): String = p.trimEnd('/').substringBeforeLast('/', "").ifEmpty { "/" }
