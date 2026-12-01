package com.hengxin.aioa.ui.term

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Base64

// 与 protocol/src/v1/term-docker.ts 同值
const val DK_FRAME_PREFIX = "dk_"
const val DK_LOG_TAIL = 500
// 认 kind = "dk" 会话, dk_inspect, dk_compose 的最低探针版本 (与 protocol DK_PROBE_MIN 同值)
const val DK_PROBE_MIN = 8
// Docker 页的会话种类 (与 protocol TERM_KIND_DK 同值)
const val TERM_KIND_DK = "dk"
private const val REQ_TIMEOUT_MS = 20_000L
private const val KEY_T = "t"
private const val KEY_ID = "id"
private const val KEY_CID = "cid"
private const val KEY_ERR = "err"
private const val TXT_NO_REPLY = "主机没有响应"
private const val TXT_LOG_END = "日志结束"

/** 与协议 DkAction 同名同值。 */
enum class DkAction(val wire: String, val label: String) { START("start", "启动"), STOP("stop", "停止"), RESTART("restart", "重启") }

// 端口: priv 容器内端口, pub 主机上的对外端口 (没发布为 null), ip 绑定的主机地址
data class DkPort(val priv: Int, val pub: Int?, val ip: String?, val type: String)
// 挂载: type bind / volume / tmpfs, src 主机路径或卷名, dst 容器内路径
data class DkMount(val type: String, val src: String, val dst: String, val rw: Boolean)
data class DkContainer(
    val id: String,
    val name: String,
    val image: String,
    val state: String,
    val status: String,
    val created: Long,
    val ports: List<DkPort>,
    val mounts: List<DkMount>,
    val project: String?,
    val service: String?,
    val cmd: String?,
    // compose 项目的工作目录与配置文件 (标签里的原样路径)
    val workdir: String? = null,
    val configFiles: List<String> = emptyList(),
)
// 单个容器的详情 (dk_inspect): 环境变量 KEY=VALUE, 重启策略, 网络 (名字 to 地址), 启动时刻 (ISO), 健康检查
data class DkInspect(val env: List<String>, val restart: String?, val networks: List<Pair<String, String?>>, val started: String?, val health: String?)
// compose 配置文件: 读到了给 text, 读不到给 err
data class DkComposeFile(val path: String, val text: String?, val err: String?)
/** available 为假: 这台主机没有 Docker 或没权限, err 写原因。 */
data class DkList(val available: Boolean, val err: String?, val containers: List<DkContainer>)

/** 日志跟随的句柄: stop 发 dk_cancel 并不再回调。 */
fun interface LogFollow {
    fun stop()
}

private fun JSONArray?.objects(): List<JSONObject> = (0 until (this?.length() ?: 0)).mapNotNull { this!!.optJSONObject(it) }
private fun JSONObject.str(k: String): String? = optString(k).takeIf { has(k) && it.isNotEmpty() }

internal fun parseContainer(o: JSONObject): DkContainer? {
    val id = o.str(KEY_ID) ?: return null
    val ports = o.optJSONArray("ports").objects().mapNotNull { p ->
        if (!p.has("priv")) return@mapNotNull null
        DkPort(p.optInt("priv"), if (p.has("pub")) p.optInt("pub") else null, p.str("ip"), p.optString("type").ifEmpty { "tcp" })
    }
    val mounts = o.optJSONArray("mounts").objects().mapNotNull { m ->
        m.str("dst")?.let { DkMount(m.optString("type"), m.optString("src"), it, m.optBoolean("rw", true)) }
    }
    val files = o.optJSONArray("configFiles")?.let { a -> (0 until a.length()).mapNotNull { a.optString(it).ifEmpty { null } } }.orEmpty()
    return DkContainer(id, o.optString("name"), o.optString("image"), o.optString("state"), o.optString("status"), o.optLong("created"), ports, mounts, o.str("project"), o.str("service"), o.str("cmd"), o.str("workdir"), files)
}

internal fun parseInspect(o: JSONObject?): DkInspect {
    val env = o?.optJSONArray("env")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
    val nets = o?.optJSONArray("networks").objects().mapNotNull { n -> n.str("name")?.let { it to n.str("ip") } }
    return DkInspect(env, o?.str("restart"), nets, o?.str("started"), o?.str("health"))
}

internal fun parseFiles(a: JSONArray?): List<DkComposeFile> = a.objects().mapNotNull { f -> f.str("path")?.let { DkComposeFile(it, if (f.has("text")) f.optString("text") else null, f.str(KEY_ERR)) } }

/**
 * 一个会话 (Docker 页的 kind = "dk" 会话) 上的 Docker 操作 (#206, 与 Web 的 term/docker.ts 同一套 dk_* 帧, 写法同 [TermFs]):
 * 请求按 id 配对 dk_res; 日志先给最近 tail 行再一直跟随, dk_log 块按 id 交给订阅者, dk_end 结束。
 * 都在主线程 (帧从主线程来)。断线时进行中的请求失败, 日志结束 (重连后由页面重新打开)。
 */
class TermDocker(private val send: (JSONObject) -> Boolean) {
    private class Stream(val data: (ByteArray) -> Unit, val end: (String) -> Unit)

    private val pending = mutableMapOf<String, CompletableDeferred<JSONObject>>()
    private val streams = mutableMapOf<String, Stream>()
    private var n = 0

    private fun newId() = "d${System.currentTimeMillis().toString(36)}${(n++).toString(36)}"

    fun onFrame(o: JSONObject) {
        val id = o.optString(KEY_ID)
        when (o.optString(KEY_T)) {
            "dk_res" -> pending.remove(id)?.complete(o)
            "dk_log" -> streams[id]?.data?.invoke(Base64.getDecoder().decode(o.optString("d")))
            "dk_end" -> streams.remove(id)?.end?.invoke(o.optString("reason").ifEmpty { TXT_LOG_END })
        }
    }

    /** 断线: 进行中的请求失败, 日志结束。 */
    fun failAll(why: String) {
        pending.values.forEach { it.completeExceptionally(IOException(why)) }
        pending.clear()
        val s = streams.values.toList()
        streams.clear()
        s.forEach { it.end(why) }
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
            throw IOException(TXT_NO_REPLY)
        }
        // available 为假时 err 是 "没有 Docker" 的说明, 不算请求失败
        val err = r.optString(KEY_ERR)
        if (err.isNotEmpty() && r.optBoolean("available", true)) throw IOException(err)
        return r
    }

    suspend fun list(): DkList {
        val r = req(JSONObject().put(KEY_T, "dk_list"))
        val list = r.optJSONArray("containers").objects().mapNotNull(::parseContainer)
        return DkList(r.optBoolean("available", true), r.optString(KEY_ERR).ifEmpty { null }, list)
    }

    suspend fun action(cid: String, action: DkAction) {
        req(JSONObject().put(KEY_T, "dk_action").put(KEY_CID, cid).put("action", action.wire))
    }

    suspend fun inspect(cid: String): DkInspect = parseInspect(req(JSONObject().put(KEY_T, "dk_inspect").put(KEY_CID, cid)).optJSONObject("inspect"))

    /** 只按项目名读: 探针从这个项目容器的标签里找配置文件。 */
    suspend fun compose(project: String): List<DkComposeFile> = parseFiles(req(JSONObject().put(KEY_T, "dk_compose").put("project", project)).optJSONArray("files"))

    /** 跟随日志: 回包成功后才返回句柄; onData 收原始字节 (已去掉 Docker 多路复用帧头), onEnd 收结束原因。 */
    suspend fun logs(cid: String, tail: Int, onData: (ByteArray) -> Unit, onEnd: (String) -> Unit): LogFollow {
        val id = newId()
        streams[id] = Stream(onData, onEnd)
        try {
            req(JSONObject().put(KEY_T, "dk_logs").put(KEY_CID, cid).put("tail", tail), id)
        } catch (e: Exception) {
            streams.remove(id)
            throw e
        }
        return LogFollow { if (streams.remove(id) != null) send(JSONObject().put(KEY_T, "dk_cancel").put(KEY_ID, id)) }
    }
}

/** 进入容器: 有 bash 用 bash, 没有退回 sh (与 Web execCommand 同一条命令)。 */
fun execCommand(name: String) = "docker exec -it $name sh -c 'command -v bash >/dev/null && exec bash || exec sh'\r"

/** 0.0.0.0:8080 → 80/tcp 写成 "8080 → 80/tcp"; 只在容器里的端口写成 "80/tcp" (与 Web portText 一致)。 */
fun portText(p: DkPort): String {
    val inner = "${p.priv}/${p.type}"
    val pub = p.pub ?: return inner
    val ip = p.ip?.takeIf { it != "0.0.0.0" && it != "::" }?.let { "$it:" }.orEmpty()
    return "$ip$pub → $inner"
}
