package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.math.roundToInt

// 与 protocol/src/index.ts 的 PROBE_VERSION 与 v1/probe-update.ts 同值, ProbeUpdatesTest 核对
const val PROBE_VERSION = 21
const val PROBE_UPDATE_TIMEOUT_MS = 120_000L
private const val MAX_SUBJECT = 64
private const val MAX_ERR = 200
private const val MAX_FILES = 1000
private const val PCT = 100
// 与 Web core/probes.ts 同值: 已装主机原地更新, 不带参数时 install.sh 沿用已装配置
private const val AGENT_UA = "hx-aioa-agent/1"
private const val INSTALL_PATH = "/install.sh"

/** 早期探针不认远程更新, 在那台机器上跑这一行。 */
fun reinstallCommand(server: String) = "curl -fsSL -A $AGENT_UA ${server.trimEnd('/')}$INSTALL_PATH | sh"

/** 一台主机在一键更新里的阶段 (#206): 已发出, 探针上报的 下载 / 重启 / 失败, 新版回来才算完成。 */
enum class UpdState(val wire: String?) { SENDING(null), DOWNLOAD("download"), RESTART("restart"), DONE(null), ERROR("error") }

/** probe_update_status 帧: 探针上报的阶段, Hub 带上主体转给在看这台主机的客户端。 */
data class ProbeStatus(val subject: String, val stage: UpdState, val done: Int? = null, val total: Int? = null, val err: String? = null)

/** 主机卡, 提示条与提示里同一种写法: 主机名优先, 大写 */
fun hostLabel(hostname: String?, subject: String) = (hostname ?: subject).uppercase()

/** 页面关心的主机字段: 在线 (含刚重启那几秒), 探针版本, 与主机卡同写法的名字; legacy 是不报版本的早期探针 */
data class ProbeHost(val subject: String, val online: Boolean, val pv: Int?, val legacy: Boolean = false, val label: String = hostLabel(null, subject)) {
    val stale: Boolean get() = pv != null && pv < PROBE_VERSION

    /** 主机卡标题行要提醒的小标 (与 Web host-model hostFace 的 probe.text 同写法, #34257): 可更新的 "v13 可更新", 不报版本的 "旧版探针" */
    val mark: String?
        get() = when {
            stale -> "v$pv 可更新"
            legacy -> "旧版探针"
            else -> null
        }

    /** 已是新版时标题行的淡色版本号 "v18"; 要提醒时看 mark */
    val version: String? get() = if (mark == null) pv?.let { "v$it" } else null
}

data class HostUpd(val subject: String, val state: UpdState, val at: Long, val done: Int? = null, val total: Int? = null, val err: String? = null) {
    val finished: Boolean get() = state == UpdState.DONE || state == UpdState.ERROR

    /** 这台在整体进度里走了多少 (与 Web shareOf 同表)。 */
    val share: Double
        get() = when {
            finished -> 1.0
            state == UpdState.RESTART -> SHARE_RESTART
            state == UpdState.DOWNLOAD && (total ?: 0) > 0 -> SHARE_DOWNLOAD + SHARE_DOWNLOAD_SPAN * (done ?: 0) / total!!
            else -> SHARE_SENDING
        }

    val text: String
        get() = when (state) {
            UpdState.SENDING -> "已发出"
            UpdState.DOWNLOAD -> total?.let { "下载 ${done ?: 0}/$it" } ?: "下载中"
            UpdState.RESTART -> "自检通过, 重启中"
            UpdState.DONE -> "已是新版"
            UpdState.ERROR -> "失败: ${err ?: "未知原因"}"
        }

    private companion object {
        const val SHARE_SENDING = 0.05
        const val SHARE_DOWNLOAD = 0.05
        const val SHARE_DOWNLOAD_SPAN = 0.6
        const val SHARE_RESTART = 0.8
    }
}

const val TXT_UPDATE_TIMEOUT = "两分钟内没回到新版本, 旧版继续在跑或已自动回退"

/** 一次一键更新: 每台的阶段; 不可变, 每个事件返回新的一份 (与 Web core/probe-updates.ts 同语义)。 */
data class UpdRun(val items: List<HostUpd>, val at: Long) {
    val over: Boolean get() = items.all { it.finished }
    val succeeded: Int get() = items.count { it.state == UpdState.DONE }
    val failed: Int get() = items.count { it.state == UpdState.ERROR }
    val percent: Int get() = (items.sumOf { it.share } / items.size.coerceAtLeast(1) * PCT).roundToInt()
    val title: String
        get() = if (!over) "正在更新探针 $succeeded/${items.size}"
        else "探针更新完成: $succeeded 台成功" + (if (failed > 0) ", $failed 台失败" else "")

    /** 提示条收起后, 同一次更新从进行到结束会换一个键, 结果重新出现 */
    val key: String get() = (if (over) "done:" else "run:") + at

    fun has(subject: String) = items.any { it.subject == subject }

    /** 还没完成的这台正在换新版: 重启那几秒仍按在线算。 */
    fun updating(subject: String) = items.any { it.subject == subject && !it.finished }

    /** 探针上报的阶段; 已完成的不再改。 */
    fun onStatus(s: ProbeStatus): UpdRun = patch(s.subject) { if (it.finished) it else it.copy(state = s.stage, done = s.done, total = s.total, err = s.err) }

    /** 发更新的请求失败。 */
    fun sendFailed(subject: String, err: String): UpdRun = patch(subject) { it.copy(state = UpdState.ERROR, err = err) }

    /** 新版回来 (在线且 pv 到最新) 就完成; 超时算失败, 探针那边已自动回退或旧版照常在跑。 */
    fun check(hosts: Map<String, ProbeHost>, now: Long): UpdRun = copy(
        items = items.map { u ->
            val h = hosts[u.subject]
            when {
                u.finished -> u
                h != null && h.online && (h.pv ?: 0) >= PROBE_VERSION -> u.copy(state = UpdState.DONE)
                now - u.at > PROBE_UPDATE_TIMEOUT_MS -> u.copy(state = UpdState.ERROR, err = u.err ?: TXT_UPDATE_TIMEOUT)
                else -> u
            }
        },
    )

    /** 失败的几台重新发; 返回要重发的主体。 */
    fun retryFailed(now: Long): Pair<UpdRun, List<String>> {
        val again = items.filter { it.state == UpdState.ERROR }.map { it.subject }
        return copy(items = items.map { if (it.subject in again) HostUpd(it.subject, UpdState.SENDING, now) else it }) to again
    }

    private fun patch(subject: String, f: (HostUpd) -> HostUpd): UpdRun =
        if (!has(subject)) this else copy(items = items.map { if (it.subject == subject) f(it) else it })

    companion object {
        fun start(subjects: List<String>, now: Long) = UpdRun(subjects.distinct().map { HostUpd(it, UpdState.SENDING, now) }, now)
    }
}

/** 没在更新时页顶的提示: 要更新的主机分三类, 标题台数是三类之和, 一键只发 ready */
data class UpdOffer(val ready: List<ProbeHost>, val offline: List<ProbeHost>, val legacy: List<ProbeHost>) {
    val total: Int get() = ready.size + offline.size + legacy.size
    val title: String get() = "$total 台主机的探针有新版本 v$PROBE_VERSION"
    val lines: List<String>
        get() = listOfNotNull(
            line(ready, "可一键更新"),
            line(offline, "离线, 上线后再更新"),
            line(legacy, "是早期探针, 要到机器上手动更新"),
        )

    /** 早期探针在哪几台跑更新命令 */
    val legacyNames: String get() = names(legacy)

    /** 收起后要更新的主机变了才再出现 */
    val key: String get() = "offer:" + (ready + offline + legacy).map { it.subject }.sorted().joinToString(",")

    companion object {
        private fun names(hs: List<ProbeHost>) = hs.joinToString(", ") { it.label }
        private fun line(hs: List<ProbeHost>, what: String) = if (hs.isEmpty()) null else "${hs.size} 台$what: ${names(hs)}"

        fun of(hosts: List<ProbeHost>): UpdOffer? {
            val stale = hosts.filter { it.stale }
            val o = UpdOffer(stale.filter { it.online }, stale.filter { !it.online }, hosts.filter { it.legacy && it.online })
            return o.takeIf { it.total > 0 }
        }
    }
}

object ProbeStatusDecode {
    private fun count(o: JSONObject, k: String): Int? = (o.opt(k) as? Number)?.takeIf { it.toDouble() == it.toInt().toDouble() }?.toInt()?.takeIf { it in 0..MAX_FILES }

    /** 与 protocol parseProbeUpdateStatus 同样的校验: 主体与阶段不对就丢, done / total 要成对且 done <= total。 */
    fun decode(o: JSONObject): ProbeStatus? {
        val subject = o.optString("subject").takeIf { it.isNotEmpty() && it.length <= MAX_SUBJECT } ?: return null
        val stage = UpdState.entries.firstOrNull { it.wire != null && it.wire == o.optString("stage") } ?: return null
        val done = count(o, "done")
        val total = count(o, "total")
        val pair = done != null && total != null && done <= total
        val err = (o.opt("err") as? String)?.take(MAX_ERR)
        return ProbeStatus(subject, stage, done.takeIf { pair }, total.takeIf { pair }, err)
    }
}
