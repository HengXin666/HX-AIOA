package com.hengxin.aioa.proto

import com.hengxin.aioa.kit.DataTone
import com.hengxin.aioa.kit.SourceFig

// 来源行 -> 组件库 SourceLine 的参数; App 与截图共用, ago 由调用方给 (App 用系统的相对时间)
private const val LOADING = "读取中"
private const val NOTE_SEP = " · "
private val KIND_ICON = mapOf(
    StripKind.Host to "server", StripKind.Metric to "activity", StripKind.Cf to "gauge", StripKind.Github to "github",
    StripKind.Space to "layout-dashboard", StripKind.Page to "puzzle", StripKind.Source to "bell",
)
private val LEVEL_TONE = mapOf(StripLevel.Danger to DataTone.Critical, StripLevel.Warning to DataTone.Warn, StripLevel.Ok to DataTone.Ok, StripLevel.Idle to DataTone.Neutral)
private val BADGE_TONE = mapOf("success" to DataTone.Ok, "warning" to DataTone.Warn, "danger" to DataTone.Critical)

data class StripLine(
    val title: String,
    val sub: String,
    val icon: String,
    val level: DataTone,
    val figs: List<SourceFig>,
    val spark: List<Float>,
    val alerts: Int,
    val critical: Boolean,
    val note: String?,
    val derived: Boolean,
)

private fun StripTone?.data(): DataTone = when (this) {
    StripTone.Danger -> DataTone.Critical
    StripTone.Warning -> DataTone.Warn
    null -> DataTone.Neutral
}

private fun sub(r: StripRow, ago: (Long) -> String): String = when {
    r.loading -> LOADING
    !r.reported -> r.seen?.let { "$NOT_REPORTED$NOTE_SEP${ago(it)}看到" } ?: r.note ?: NOT_REPORTED
    else -> r.at?.let(ago) ?: r.note.orEmpty()
}

fun stripLine(r: StripRow, ago: (Long) -> String): StripLine {
    val notes = r.alerts.take(1).map { it.title } + r.warns.map { it.text }
    return StripLine(
        r.title, sub(r, ago), r.icon ?: KIND_ICON.getValue(r.kind), LEVEL_TONE.getValue(r.level),
        r.figs.map { f -> SourceFig(f.value ?: f.time?.let(ago) ?: "-", f.label, f.tone.data(), f.delta?.text, BADGE_TONE[f.delta?.tone] ?: DataTone.Neutral) },
        r.spark.orEmpty(), r.alerts.size, r.alerts.any { it.severity == SEVERITY_CRITICAL },
        notes.takeIf { it.isNotEmpty() }?.joinToString(NOTE_SEP), r.warns.any { it.derived },
    )
}
