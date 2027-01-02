package com.hengxin.aioa.ui.res

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.BigReadout
import com.hengxin.hxui.Card
import com.hengxin.hxui.DATA_VALUE_SP
import com.hengxin.hxui.DataTone
import com.hengxin.hxui.STATUS_GAP
import com.hengxin.hxui.STATUS_H
import com.hengxin.hxui.color
import com.hengxin.hxui.dataToneOf
import com.hengxin.hxui.FlatSwitch
import com.hengxin.hxui.Glyph
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.PageAction
import com.hengxin.hxui.PageFrame
import com.hengxin.hxui.Readout
import com.hengxin.hxui.Readouts
import com.hengxin.hxui.TabItem
import com.hengxin.hxui.Tabs
import com.hengxin.hxui.TickMeter
import com.hengxin.hxui.TickPart
import androidx.compose.runtime.remember
import com.hengxin.aioa.proto.AlertField
import com.hengxin.aioa.proto.HostCard
import com.hengxin.aioa.proto.HostVals
import com.hengxin.aioa.proto.TrendRange
import com.hengxin.aioa.proto.hostFace
import com.hengxin.aioa.proto.hostLabel
import com.hengxin.aioa.ui.beatsNow
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.FIELD_CPU
import com.hengxin.aioa.ui.FIELD_DISK
import com.hengxin.aioa.ui.FIELD_LOAD
import com.hengxin.aioa.ui.UNIT_CORE
import com.hengxin.aioa.ui.ago
import com.hengxin.aioa.ui.byteScale
import com.hengxin.aioa.ui.one
import com.hengxin.aioa.ui.pview.PluginSlotBlocks
import com.hengxin.aioa.ui.pview.SLOT_CTX_HOST
import com.hengxin.aioa.ui.pview.SLOT_HOST_DETAIL
import com.hengxin.aioa.ui.size
import com.hengxin.aioa.ui.uptime

private const val TAB_OV = "ov"
private const val TAB_PLUG = "plug"
private const val FIELD_MEM = "mem"
private const val FIELD_RX = "rx"
private const val FIELD_TX = "tx"
private const val FIELD_TEMP = "temp"
private const val HOT = 90.0
private const val WARN = 80.0
private const val BUSY = 60.0
private const val KIB = 1024.0
private const val OFF_ALPHA = 0.55f
private const val CPU_TICKS = 60
private const val SMALL_TICKS = 30
private val SMALL_H = 10.dp

/** CPU / 内存 / 磁盘 占用的语义: 到 80% 留意, 到 90% 严重; 没数据是中性。 */
private fun usageTone(pct: Double?): DataTone = pct?.let { dataToneOf(it.toFloat(), WARN.toFloat(), HOT.toFloat()) } ?: DataTone.Neutral

/**
 * 主机详情 (S12 L3, #167 探针样式 v3 对照 Web HostDetail): 页头 (钉住终端) → 分段 [概览 / 插件]; 概览先是状态条 (告警 / 离线 / 无告警) 与旧版探针条,
 * 在线是活动卡 + 24 小时在线, 离线换成离线处置卡, 再是走势 (1h / 6h / 24h 六张图 + 探针没报); 活动卡 (refs/activity-card.png: CPU 大数字 + 刻度条,
 * 内存 / 磁盘两列, 读数行, 次按钮 + 主按钮), 最后是自动更新与删除; 插件 = host.detail 插槽。
 */
@Composable
internal fun ResHostPage(chat: ChatModel, h: HostCard, act: ResActions, pins: ResPins, back: () -> Unit, focus: AlertField? = null) {
    val hosts = chat.metrics.hosts
    val pin = PIN_TERM + h.subject
    val pinned = pins.has(pin, hosts)
    var tab by rememberSaveable(h.subject) { mutableStateOf(TAB_OV) }
    // 告警标点进来 (或状态条里点某一项) 要看的那张走势; 时间范围默认 24 小时 (同 Web)
    var aim by remember(h.subject, focus) { mutableStateOf(focus) }
    var range by rememberSaveable(h.subject) { mutableStateOf(TrendRange.H24) }
    val action = if (h.shell) PageAction(if (pinned) "取消钉住终端" else "钉住终端", "pin", active = pinned) { pins.toggle(pin, hosts) } else null
    PageFrame(h.hostname ?: h.subject, back, sub = status(h), action = action) {
        Tabs(listOf(TabItem(TAB_OV, "概览"), TabItem(TAB_PLUG, "插件")), tab, { tab = it }, Modifier.fillMaxWidth())
        if (tab == TAB_PLUG) {
            PluginSlotBlocks(SLOT_HOST_DETAIL, chat.views, mapOf(SLOT_CTX_HOST to h.subject))
            return@PageFrame
        }
        val m = chat.metrics
        val now = System.currentTimeMillis()
        val v = HostVals.of(hostValues(m, h))
        val brief = hostBrief(h)
        val face = hostFace(brief, h.online, v)
        // 动作只给主账号 (服务端接口只认主人), 与 Web owner 同口径; 命令与主机菜单 / 一键更新提示条同一条
        val upd = act.probeUpdate
        val label = hostLabel(h.hostname, h.subject)
        HostStatusBar(face, v, h.seen, now, { aim = it })
        HostUpgradeBar(
            h.pv, h.pv == null && brief.reported, h.online,
            onUpdate = upd?.let { { act.updateHost(h.subject) } }, onCopy = upd?.let { u -> { u.copyReinstall(label) } },
            running = m.run?.items?.firstOrNull { it.subject == h.subject }?.text,
        )
        if (h.online) {
            ActivityCard(chat, h, act)
            HostUptime(h)
        } else HostOfflineCard(
            h.seen, now, h.last?.values?.let { HostVals.of(it) }, h.last?.ts, beatsNow(h, now), h.avail,
            onCopy = upd?.let { u -> { u.copyReinstall(label) } }, onDelete = upd?.let { { act.deleteHost(h.subject) } },
        )
        HostTrendBlock(m.buffer(h.subject), h.cores, h.online, h.last?.values?.get(FIELD_TEMP), range, { range = it }, focus = aim)
        // 更新探针与自动更新只有主账号能做 (服务端接口只认主人)
        val auto = act.probeUpdate != null && h.pv != null
        KitRowGroup {
            if (auto) KitRow("自动更新", "服务端有新版探针时, 这台一上线就自动更新; 自检不过留旧版, 6 小时后再试。", subLines = 2, lead = { GlassGlyph("refresh-cw") }, end = { FlatSwitch(h.auto) { on -> act.setAuto(h.subject, on) } })
            if (h.online && h.shell) KitRow(TXT_DOCKER, "按 compose 项目看容器, 日志与配置文件", lead = { GlassGlyph("container") }, end = { Go() }, onClick = act.openDocker)
            KitRow("删除主机", "探针要在主机上另外卸载", lead = { GlassGlyph("trash-2", Aioa.colors.danger) }, onClick = { act.deleteHost(h.subject) })
        }
    }
}

private fun status(h: HostCard): String = listOfNotNull(
    if (h.online) "在线" else "离线 · ${ago(h.seen)}",
    h.ip, h.os, h.pv?.let { "探针 v$it" },
).joinToString(" · ")

/** 用量: (已用, 单位 "/ 总量 单位"); 没有总量时只给百分比。 */
private fun used(pct: Double?, total: Double?): Pair<String, String> {
    if (pct == null) return DASH to ""
    if (total == null || total <= 0) return pct.toInt().toString() to "%"
    val (div, u) = byteScale(total)
    return one(total * pct / PCT / div) to "/ ${one(total / div)} $u"
}

private fun rate(kbps: Double?): String = kbps?.let { size(it * KIB) + "/s" } ?: DASH

@Composable
private fun ActivityCard(chat: ChatModel, h: HostCard, act: ResActions) {
    val v = hostValues(chat.metrics, h)
    val cpu = v[FIELD_CPU]
    val tone = usageTone(cpu)
    val note = listOfNotNull(
        when {
            cpu == null -> null
            cpu >= HOT -> "高负载"
            cpu >= BUSY -> "忙"
            else -> "空闲"
        },
        h.cores?.let { "$it $UNIT_CORE" },
        v[FIELD_LOAD]?.let { "负载 ${one(it)}" },
    ).joinToString(" · ")
    // 有最近 1 小时的读数就在卡外画 CPU 走势卡 (v4 主机详情, 不叠卡中卡), 刚上线还没点时退回卡里的大数字 + 占用条
    val buf = chat.metrics.buffer(h.subject)
    val trend = hostCpuPoints(buf) != null
    if (trend) HostCpuStat(buf, cpu, note, tone)
    Card(Modifier.alpha(if (h.online) 1f else OFF_ALPHA)) {
        if (!trend) {
            BigReadout("CPU", cpu?.let { one(it) } ?: DASH, unit = "%", note = note, sizeSp = DATA_VALUE_SP, tone = tone)
            TickMeter(listOf(TickPart(((cpu ?: 0.0) / PCT).toFloat(), tone.color())), height = STATUS_H)
        }
        Row(Modifier.fillMaxWidth().padding(top = if (trend) 0.dp else 8.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.Top) {
            Small("内存", v[FIELD_MEM], h.memTotal, Modifier.weight(1f))
            Small("磁盘", v[FIELD_DISK], h.diskTotal, Modifier.weight(1f))
        }
        Readouts(
            listOfNotNull(
                Readout("下行", rate(v[FIELD_RX])),
                Readout("上行", rate(v[FIELD_TX])),
                Readout("在线率", h.avail?.let { "${one(it)}%" } ?: DASH),
                h.bootAt?.takeIf { h.online }?.let { Readout("已运行", uptime(it)) },
            ),
            Modifier.padding(top = 8.dp),
        )
        val canUpdate = act.probeUpdate != null && h.online && h.pv != null
        val canTerm = h.online && h.shell
        if (canUpdate || canTerm) Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (canUpdate) HxButton("更新探针", { act.updateHost(h.subject) }, Modifier.weight(1f), HxButtonVariant.Secondary, icon = "refresh-cw")
            if (canTerm) HxButton("打开终端", { act.openTerm(h.subject) }, Modifier.weight(1f), icon = "terminal")
        }
    }
}

@Composable
private fun Small(label: String, pct: Double?, total: Double?, modifier: Modifier) {
    val (value, unit) = used(pct, total)
    val free = if (pct != null && total != null && total > 0) {
        val (div, u) = byteScale(total * (PCT - pct) / PCT)
        "还剩 ${one(total * (PCT - pct) / PCT / div)} $u"
    } else ""
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val tone = usageTone(pct)
        BigReadout(label, value, unit = unit, note = free, sizeSp = DATA_VALUE_SP, tone = tone)
        TickMeter(listOf(TickPart(((pct ?: 0.0) / PCT).toFloat(), tone.color())), height = SMALL_H)
    }
}
