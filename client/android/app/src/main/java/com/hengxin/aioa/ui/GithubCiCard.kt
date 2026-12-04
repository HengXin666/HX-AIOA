package com.hengxin.aioa.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BigNumber
import com.hengxin.aioa.kit.DataCard
import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.dataToneOf
import com.hengxin.aioa.kit.RingMeter
import com.hengxin.aioa.kit.TickPart
import com.hengxin.aioa.kit.chartPalette

// CI 成功率 (布局 v2 数据卡): 成功 / 失败 / 运行中 / 其他 四段的分段环, 中间是成功率; GitHub 页按各仓库最新一次, 仓库页按最近几次运行
private const val CI_PCT = 100
private const val RING_SP = 17

/** 一组 CI 结果里各状态的个数 (按 成功, 失败, 运行中, 其他 的顺序)。 */
data class CiTally(val ok: Int, val failed: Int, val running: Int, val other: Int) {
    val total get() = ok + failed + running + other
    /** 成功率只算跑完的 (成功 + 失败), 都没跑完时为 null。 */
    val rate: Int? get() = (ok + failed).takeIf { it > 0 }?.let { (ok * CI_PCT + it / 2) / it }
}

fun ciTally(statuses: List<CiStatus?>): CiTally = CiTally(
    statuses.count { it == CiStatus.SUCCESS },
    statuses.count { it == CiStatus.FAILURE },
    statuses.count { it == CiStatus.RUNNING },
    statuses.count { it == null || it == CiStatus.CANCELLED || it == CiStatus.UNKNOWN },
)

@Composable
private fun ringParts(t: CiTally): List<TickPart> {
    val c = Aioa.colors
    val n = t.total.coerceAtLeast(1).toFloat()
    return listOf(
        TickPart(t.ok / n, c.success, "成功"),
        TickPart(t.failed / n, c.danger, "失败"),
        TickPart(t.running / n, c.warning, "运行中"),
        TickPart(t.other / n, c.textSecondary, "其他"),
    )
}

// 成功率低于这里算留意 / 严重
private const val CI_WARN = 90f
private const val CI_CRIT = 70f

/**
 * CI 数据卡: 大数字是成功率, 变化胶囊写失败个数 (红), 说明行给 caption; 右边分段环。
 * scope 写在右上 ("各仓库最新" / "最近 20 次")。没有任何结果时不显示。
 */
@Composable
fun CiRateCard(statuses: List<CiStatus?>, scope: String, caption: String, onClick: (() -> Unit)? = null) {
    val t = ciTally(statuses)
    if (t.total == 0) return
    val c = Aioa.colors
    val rate = t.rate
    val tone: Color = when {
        t.failed > 0 -> c.danger
        t.running > 0 -> c.warning
        else -> c.success
    }
    DataCard(
        ICON_RUN, "CI 成功率", rate?.toString() ?: "-", unit = if (rate != null) "%" else "", meta = scope,
        delta = when {
            t.failed > 0 -> "${t.failed} 失败"
            t.running > 0 -> "${t.running} 运行中"
            else -> "全部通过"
        },
        deltaTone = tone, caption = caption, accent = chartPalette().green, onClick = onClick,
        tone = rate?.let { dataToneOf(it.toFloat(), CI_WARN, CI_CRIT, lowerIsWorse = true) } ?: DataTone.Neutral,
    ) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            RingMeter(ringParts(t)) { BigNumber("${t.ok}/${t.total}", sizeSp = RING_SP) }
        }
    }
}
