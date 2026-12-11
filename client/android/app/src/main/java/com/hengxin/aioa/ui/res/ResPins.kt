package com.hengxin.aioa.ui.res

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.HostCard

internal const val R_HOST = "host:"
internal const val R_CF = "cf"
internal const val R_DRIVE = "drive"
internal const val R_GH = "gh"
internal const val R_GH_REPO = "gh:"
internal const val R_GH_PICK = "gh#pick"
internal const val R_SPACE = "space:"
internal const val PIN_TERM = "term:"
internal const val PIN_DOCKER = "docker"
internal const val TXT_TITLE = "资源"
internal const val TXT_DRIVE = "网盘"
internal const val TXT_ADD = "添加"
internal const val TXT_MANAGE = "管理"
internal const val TXT_ADD_HOST = "添加主机"
internal const val TXT_ADD_HOST_SUB = "一行命令安装探针"
internal const val TXT_TERM = "终端"
internal const val TXT_DOCKER = "Docker"
internal const val TITLE_SP = 28
internal const val PCT = 100.0
internal const val DASH = "-"
// 底部分区芯片 (40 高 + 上下 8) 不能盖住最后一块
internal val CHIPS_PAD = 72.dp
// 分区芯片判断当前分区时的余量: 分区头滚到顶附近就算到了
internal const val CHIP_SLACK = 48
private const val PREFS = "res_station"
private const val KEY_PINS = "pins"
private const val SEP = ","

/** 钉住的工具 (S12 站顶): 终端 (每台主机一个) 与 Docker; 存本机, 顺序就是钉住的先后。 */
class ResPins(private val context: Context) {
    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    // null: 从没改过, 按默认 (Docker + 第一台开了终端的主机)
    var keys by mutableStateOf(prefs.getString(KEY_PINS, null)?.split(SEP)?.filter { it.isNotEmpty() })
        private set

    fun has(key: String, hosts: List<HostCard>) = key in effective(hosts)

    fun effective(hosts: List<HostCard>): List<String> = keys ?: listOfNotNull(
        hosts.firstOrNull { it.shell }?.let { PIN_TERM + it.subject },
        PIN_DOCKER.takeIf { hosts.any { it.shell } },
    )

    fun toggle(key: String, hosts: List<HostCard> = emptyList()) {
        val cur = effective(hosts)
        val next = if (key in cur) cur - key else cur + key
        keys = next
        prefs.edit().putString(KEY_PINS, next.joinToString(SEP)).apply()
    }
}

@Composable
internal fun rememberPins(context: Context): ResPins = remember { ResPins(context.applicationContext) }

/** 一块钉住的工具砖: 键, 图标, 名称, 一行状态; 主机离线或没开终端时不可用。 */
internal class PinTool(val key: String, val icon: String, val title: String, val status: String, val live: Boolean)

internal fun pinnedTools(pins: ResPins, hosts: List<HostCard>): List<PinTool> = pins.effective(hosts).mapNotNull { k ->
    when {
        k == PIN_DOCKER -> {
            val n = hosts.count { it.shell && it.online }
            if (hosts.none { it.shell }) null else PinTool(k, "container", TXT_DOCKER, if (n > 0) "$n 台可用" else "主机离线", n > 0)
        }
        k.startsWith(PIN_TERM) -> hosts.firstOrNull { it.subject == k.removePrefix(PIN_TERM) }?.let { h ->
            PinTool(k, "terminal", "${h.hostname ?: h.subject} $TXT_TERM", if (h.online && h.shell) "在线" else if (!h.shell) "没开终端" else "离线", h.online && h.shell)
        }
        else -> null
    }
}
