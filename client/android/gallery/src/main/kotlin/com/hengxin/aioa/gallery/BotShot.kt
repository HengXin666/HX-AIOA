package com.hengxin.aioa.gallery

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.BotBoardView
import com.hengxin.aioa.kit.BotChartPreset
import com.hengxin.aioa.kit.BotRange
import com.hengxin.aioa.kit.BotRow
import com.hengxin.aioa.kit.DirectState
import com.hengxin.aioa.kit.DirectStatus
import com.hengxin.aioa.kit.OvWho
import com.hengxin.aioa.kit.botsByPerson
import com.hengxin.aioa.kit.sortRows
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import java.time.OffsetDateTime

private const val SCALE = 3f
private const val W = 390
private const val ROW_H = 30
private const val HEAD_H = 170

private fun time(s: String): Long = runCatching { OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrDefault(0L)

/**
 * Bot 工作面板截图 (#1115 P6): 用 hxoad /v1/overview 的一份快照 (JSON 文件) 画安卓同一个 BotBoardView, 与 Web 同一时刻的截图对照。
 * 参数: 快照文件 (可带 who, 同总览令牌回应) 输出 png; ./gradlew :gallery:botShot -PdesktopOnly=true -Psnap=<json> -Pout=<png>
 */
fun main(args: Array<String>) {
    val snap = JSONObject(File(args[0]).readText())
    val now = time(snap.getString("now"))
    val a = snap.getJSONArray("rows")
    val rows = (0 until a.length()).map { i ->
        val o = a.getJSONObject(i)
        val today = o.optJSONObject("today") ?: JSONObject()
        val segs = today.optJSONArray("segs")
        val past = o.optJSONArray("days")?.let { d -> (0 until d.length()).map { d.getJSONObject(it) }.filter { it.optString("day") != today.optString("day") } }.orEmpty()
            .flatMap { d -> d.optJSONArray("segs")?.let { x -> (0 until x.length()).map { j -> x.getJSONArray(j).let { time(it.getString(0)) to time(it.getString(1)) } } }.orEmpty() }
        BotRow(
            o.optString("id"), o.optString("label"), o.optString("agent"), o.optString("space"), o.optString("state", "quiet"), o.optInt("sessions", 1),
            o.optString("step"), o.optString("step_title"), o.optInt("attention"), o.optBoolean("running"), time(o.optString("last")),
            today.optLong("ms"), past + if (segs == null) emptyList() else (0 until segs.length()).map { j -> segs.getJSONArray(j).let { time(it.getString(0)) to time(it.getString(1)) } },
        )
    }
    val arg = { i: Int -> args.getOrNull(i)?.takeIf { it != "-" } }
    // who (#1667): 同 App 从总览令牌回应拿的 连接令牌 → 接入; 快照文件里可带, 没有就照旧画身份名
    val w = snap.optJSONObject("who")
    val who = w?.keys()?.asSequence()?.associateWith { k -> w.getJSONObject(k).let { OvWho(it.optString("grant"), it.optString("name")) } }.orEmpty()
    val s = DirectStatus(DirectState.LIVE, snap.optString("host"), now, rows = sortRows(rows).take(arg(6)?.toIntOrNull() ?: rows.size), who = who)
    // 交互后的样子 (#17938): 参数 3 范围 (DAY/WORK/H3/H6), 4 缩放, 5 读值 "比例,行", 6 点开 "行,第几块", 7 只画前几行
    val pair = { a: String? -> a?.split(",")?.takeIf { it.size == 2 } }
    val preset = BotChartPreset(
        arg(2)?.let { BotRange.valueOf(it) } ?: BotRange.DAY, arg(3)?.toFloatOrNull() ?: 1f,
        pair(arg(4))?.let { it[0].toFloat() to it[1].toInt() }, pair(arg(5))?.let { it[0].toInt() to it[1].toInt() },
    )
    val h = HEAD_H + ROW_H * botsByPerson(s.rows, s.who).size + if (preset.open != null) 190 else 0
    val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
        CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
            LiuliStage { Column(Modifier.padding(16.dp)) { BotBoardView(s, now, preset = preset) } }
        }
    }
    scene.render(0L)
    val image = scene.render(1_000_000_000L)
    File(args[1]).apply { parentFile?.mkdirs() }.writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
    scene.close()
}
