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
import com.hengxin.aioa.kit.BotRow
import com.hengxin.aioa.kit.DirectState
import com.hengxin.aioa.kit.DirectStatus
import com.hengxin.aioa.kit.sortRows
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import java.time.OffsetDateTime

private const val SCALE = 3f
private const val W = 390
private const val ROW_H = 54
private const val HEAD_H = 110

private fun time(s: String): Long = runCatching { OffsetDateTime.parse(s).toInstant().toEpochMilli() }.getOrDefault(0L)

/**
 * Bot 工作面板截图 (#1115 P6): 用 hxoad /v1/overview 的一份快照 (JSON 文件) 画安卓同一个 BotBoardView, 与 Web 同一时刻的截图对照。
 * 参数: 快照文件 输出 png; ./gradlew :gallery:botShot -PdesktopOnly=true -Psnap=<json> -Pout=<png>
 */
fun main(args: Array<String>) {
    val snap = JSONObject(File(args[0]).readText())
    val now = time(snap.getString("now"))
    val a = snap.getJSONArray("rows")
    val rows = (0 until a.length()).map { i ->
        val o = a.getJSONObject(i)
        val today = o.optJSONObject("today") ?: JSONObject()
        val segs = today.optJSONArray("segs")
        BotRow(
            o.optString("id"), o.optString("label"), o.optString("agent"), o.optString("space"), o.optString("state", "quiet"), o.optInt("sessions", 1),
            o.optString("step"), o.optString("step_title"), o.optInt("attention"), o.optBoolean("running"), time(o.optString("last")),
            today.optLong("ms"), if (segs == null) emptyList() else (0 until segs.length()).map { j -> segs.getJSONArray(j).let { time(it.getString(0)) to time(it.getString(1)) } },
        )
    }
    val s = DirectStatus(DirectState.LIVE, snap.optString("host"), now, rows = sortRows(rows))
    val h = HEAD_H + ROW_H * rows.size
    val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
        CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
            LiuliStage { Column(Modifier.padding(16.dp)) { BotBoardView(s, now) } }
        }
    }
    val image = scene.render(1_000_000_000L)
    File(args[1]).apply { parentFile?.mkdirs() }.writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
    scene.close()
}
