package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.KitLoading
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.graphics.Color
import androidx.compose.foundation.clickable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.MetaRow
import androidx.compose.ui.text.font.FontWeight
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.net.Api
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

// CF 存储: R2/KV/D1 的大小与本期用量对照免费额度, 下面列出每个桶/库; 服务端缓存 5 分钟
private const val PATH = "api/v1/cf/storage"
private const val UNIT_BYTES = "B"
private const val WARN = 0.8f
private val KIND_LABEL = mapOf("r2" to "R2", "kv" to "KV", "d1" to "D1")
private val KIND_ICON = mapOf("r2" to "archive", "kv" to "key-round", "d1" to "hard-drive")

private fun JSONArray?.objs(): List<JSONObject> = this?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

private fun bytesText(v: Long): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var x = v.toDouble()
    var i = 0
    while (x >= 1024 && i < units.lastIndex) { x /= 1024; i++ }
    return if (i == 0) "$v B" else String.format(Locale.US, "%.1f %s", x, units[i])
}

private fun amount(v: Long, unit: String) = if (unit == UNIT_BYTES) bytesText(v) else String.format(Locale.US, "%,d %s", v, unit)

private fun periodText(p: String) = when (p) {
    "月" -> "本月"
    "日" -> "今天"
    else -> "当前"
}

private const val CACHE_NAME = "cf-storage"

@Composable
fun CfStorageSection() {
    val data = rememberCached(CACHE_NAME, PATH)
    val body = data.body
    val error = if (body == null) data.error else ""
    val c = Aioa.colors
    val b = body
    when {
        error.isNotEmpty() -> SettingsGroup("R2 / KV / D1") { NoteRow(error, c.danger) }
        b == null -> SettingsGroup("R2 / KV / D1") { KitLoading(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), rows = 1) }
        !b.optBoolean("configured") -> Unit
        else -> {
            val quotas = b.optJSONArray("quotas").objs()
            val workers = topWorkers(quotas.map { partsOf(it) to it.optLong("limit") })
            val colorOf = workerColors(workers)
            SettingsGroup("R2 / KV / D1 额度", footer = "R2 操作按月 (UTC) 计, KV 与 D1 按天; 存储量不重置。按绑定它的 worker 分色, 点一项看明细。") {
                if (workers.isNotEmpty()) Legend(workers, colorOf)
                quotas.forEachIndexed { i, q ->
                    if (i > 0 || workers.isNotEmpty()) RowDivider(false)
                    QuotaRow(q, colorOf)
                }
                b.optJSONArray("errors").let { e -> (0 until (e?.length() ?: 0)).forEach { NoteRow(e!!.optString(it), c.danger) } }
            }
            val stores = b.optJSONArray("stores").objs()
            if (stores.isNotEmpty()) SettingsGroup("桶与数据库") {
                stores.forEachIndexed { i, s ->
                    if (i > 0) RowDivider(false)
                    StoreRow(s)
                }
            }
        }
    }
}

@Composable
private fun QuotaRow(q: JSONObject, colorOf: (String) -> Color) {
    val c = Aioa.colors
    val by = partsOf(q)
    var open by remember { mutableStateOf(false) }
    val used = q.optLong("used")
    val limit = q.optLong("limit")
    val unit = q.optString("unit")
    val ratio = if (limit > 0) used.toFloat() / limit else 0f
    val mod = if (by.isNotEmpty()) Modifier.clickable { open = !open } else Modifier
    Column(mod.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth()) {
            Text(q.optString("label"), c.text, 15, Modifier.weight(1f))
            Text(String.format(Locale.US, "%.1f%%", ratio * 100), if (ratio >= WARN) c.danger else c.text, 15, weight = FontWeight.Medium)
        }
        if (by.isNotEmpty()) SegBar(by, limit, colorOf) else UseMeter(ratio, ratio >= WARN)
        Text("${periodText(q.optString("period"))} ${amount(used, unit)} / ${amount(limit, unit)}", c.textSecondary, 12)
        if (open) PartList(by, colorOf) { amount(it, unit) }
    }
}

/** 一个桶 / 库 (布局 v2 MetaRow): 玻璃图标块按种类, 名字, 绑定的 worker 与对象数, 右侧大小与种类。 */
@Composable
private fun StoreRow(s: JSONObject) {
    val kindKey = s.optString("kind")
    val kind = KIND_LABEL[kindKey] ?: kindKey
    val detail = buildList {
        s.optString("worker").ifEmpty { null }?.let { add(it) }
        if (s.has("objects")) add("${s.optLong("objects")} 个对象")
        add("近期 ${s.optLong("ops")} 次操作")
    }.joinToString(" · ")
    MetaRow(s.optString("name"), detail, value = bytesText(s.optLong("bytes")), status = kind, lead = { GlassGlyph(KIND_ICON[kindKey] ?: "hard-drive") })
}
