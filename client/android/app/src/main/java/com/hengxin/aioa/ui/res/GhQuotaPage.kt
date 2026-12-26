package com.hengxin.aioa.ui.res

import com.hengxin.aioa.browser.Browser
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.AioaColors
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.LineChart
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Point
import com.hengxin.hxui.TickMeter
import com.hengxin.hxui.TickPart
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.ui.settings.ActionRow
import com.hengxin.aioa.ui.settings.InfoRow
import com.hengxin.aioa.ui.settings.NoteRow
import com.hengxin.aioa.ui.settings.SettingsGroup
import com.hengxin.aioa.ui.settings.SettingsPageFrame
import com.hengxin.aioa.ui.settings.rememberCached
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// GitHub Actions 额度 (#766): 与 Web 的 GhQuotaPage 同一个接口; 服务端缓存 1 小时, 这里只在打开时取, 不轮询
const val GH_QUOTA_TITLE = "GitHub 额度"
private const val PATH = ApiPaths.PATH_GITHUB_QUOTA
private const val CACHE = "gh-quota"
// ResPins.kt 已有同包 internal PCT (100.0), 这里换名免得冲突
private const val GH_PCT = 100
private const val DAY_MS = 86_400_000L
private const val HOUR_MS = 3_600_000L
private const val METER_TICKS = 40
private val METER_H = 14.dp

/** 读不到账单时服务端给的授权指引 (#780): 认出的令牌种类与来源, 步骤, 直达链接; 这里只照着画。 */
class GhAuthHelp(val kind: String, val title: String, val steps: List<String>, val links: List<Pair<String, String>>)
class GhQuotaRepo(val repo: String, val mine: Boolean, val private: Boolean?, val minutes: Double?, val runs: Long?, val failed: Int, val sampled: Int, val avgMin: Double?, val error: String)
class GhQuota(
    val at: Long, val login: String, val month: String, val resetAt: Long, val plan: String, val included: Long, val used: Double?, val free: Double?,
    val level: String, val storageGb: Double?, val includedStorageGb: Double, val paid: Double?, val days: List<Pair<String, Double>>,
    val repos: List<GhQuotaRepo>, val needScope: String, val billingError: String, val auth: GhAuthHelp? = null,
) {
    val ratio: Float? get() = used?.let { (it / included.coerceAtLeast(1)).toFloat() }
}

private fun JSONObject.numOrNull(k: String): Double? = if (isNull(k) || !has(k)) null else optDouble(k)

private fun parseAuth(o: JSONObject?): GhAuthHelp? = o?.let { a ->
    val steps = a.optJSONArray("steps")?.let { s -> (0 until s.length()).map { s.optString(it) } }.orEmpty()
    val links = a.optJSONArray("links")?.let { s -> (0 until s.length()).mapNotNull { s.optJSONObject(it) }.map { it.optString("label") to it.optString("url") } }.orEmpty()
    GhAuthHelp(a.optString("kind"), a.optString("title"), steps, links)
}

fun parseGhQuota(o: JSONObject): GhQuota {
    val days = o.optJSONArray("days")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { it.optString("date") to it.optDouble("minutes") } }.orEmpty()
    val repos = o.optJSONArray("repos")?.let { a ->
        (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { r ->
            GhQuotaRepo(
                r.optString("repo"), r.optBoolean("mine"), if (r.isNull("private")) null else r.optBoolean("private"), r.numOrNull("minutes"),
                if (r.isNull("runs")) null else r.optLong("runs"), r.optInt("failed"), r.optInt("sampled"), r.numOrNull("avgMin"), r.optString("error"),
            )
        }
    }.orEmpty()
    return GhQuota(
        o.optLong("at"), o.optString("login"), o.optString("month"), o.optLong("resetAt"), o.optString("plan").ifEmpty { "free" }, o.optLong("included"),
        o.numOrNull("used"), o.numOrNull("free"), o.optString("level"), o.numOrNull("storageGb"), o.optDouble("includedStorageGb"), o.numOrNull("paid"),
        days, repos, if (o.isNull("needScope")) "" else o.optString("needScope"), if (o.isNull("billingError")) "" else o.optString("billingError"),
        parseAuth(if (o.isNull("auth")) null else o.optJSONObject("auth")),
    )
}

/** 等级色由服务端定 (ok / warn / danger / unknown), 这里只照着取令牌色。 */
fun levelColor(level: String, c: AioaColors): Color = when (level) {
    "ok" -> c.success
    "warn" -> c.warning
    "danger" -> c.danger
    else -> c.textSecondary
}

private fun num(v: Double): String = String.format(Locale.US, if (v % 1.0 == 0.0) "%,.0f" else "%,.1f", v)

/** 读数: 百分比, 缺权限 "?"。 */
fun quotaPct(q: GhQuota): String = q.ratio?.let { "${(it * GH_PCT).toInt()}%" } ?: "?"

fun quotaSub(q: GhQuota): String = when {
    q.used != null -> "本月 ${num(q.used)} / ${num(q.included.toDouble())} 分钟"
    q.auth != null -> q.auth.title
    q.needScope.isNotEmpty() -> "令牌缺 ${q.needScope} 权限, 读不到账单"
    else -> q.billingError.ifEmpty { "读不到账单" }
}

/** 入口行 (切点 ui.res.ghquota.entry): GitHub 页顶部 (#780, 只此一处); 图标与百分比按等级上色, 没取到时不显示; card 时自带一张行卡。 */
@Composable
fun GhQuotaEntry(onOpen: () -> Unit, modifier: Modifier = Modifier, card: Boolean = false) {
    val q = rememberCached(CACHE, PATH).body?.let(::parseGhQuota) ?: return
    if (card) KitRowGroup(modifier) { GhQuotaRow(q, onOpen) } else GhQuotaRow(q, onOpen, modifier)
}

@Composable
fun GhQuotaRow(q: GhQuota, onOpen: (() -> Unit)?, modifier: Modifier = Modifier) {
    val c = Aioa.colors
    val tone = levelColor(q.level, c)
    KitRow(
        GH_QUOTA_TITLE, quotaSub(q), modifier, value = quotaPct(q), valueColor = tone,
        lead = { GlassGlyph("gauge", if (q.level == "warn" || q.level == "danger") tone else c.text) }, end = if (onOpen != null) ({ MetaChevron() }) else null, onClick = onOpen,
        below = { q.ratio?.let { TickMeter(listOf(TickPart(it.coerceIn(0f, 1f), tone)), ticks = METER_TICKS, height = METER_H) } },
    )
}

private fun resetIn(at: Long, now: Long = System.currentTimeMillis()): String {
    val left = (at - now).coerceAtLeast(0)
    return "${left / DAY_MS} 天 ${(left % DAY_MS) / HOUR_MS} 小时"
}

/** GitHub 额度整页: 本月全局, 缺权限说明, 按天走势, 分仓库排行。 */
@Composable
fun GhQuotaPage(onBack: (() -> Unit)?) {
    var reload by remember { mutableIntStateOf(0) }
    var fresh by remember { mutableStateOf(false) }
    val data = rememberCached(CACHE, PATH, if (fresh) mapOf("fresh" to "1") else emptyMap(), reload)
    val c = Aioa.colors
    SettingsPageFrame(GH_QUOTA_TITLE, onBack) {
        val q = data.body?.let(::parseGhQuota)
        when {
            q == null && data.error.isNotEmpty() -> SettingsGroup { NoteRow(data.error, c.danger) }
            q == null -> SettingsGroup { KitLoading(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), rows = 2) }
            else -> GhQuotaBody(q) { fresh = true; reload++ }
        }
    }
}

@Composable
fun GhQuotaBody(q: GhQuota, onRefresh: () -> Unit) {
    val c = Aioa.colors
    val tone = levelColor(q.level, c)
    q.auth?.let { AuthHelp(it) }
    if (q.billingError.isNotEmpty()) SettingsGroup("账单暂时读不到") { NoteRow("${q.billingError}; 下面只有运行抽样。", c.warning) }
    val at = SimpleDateFormat("HH:mm", Locale.CHINA).format(Date(q.at))
    SettingsGroup("本月 Actions 分钟 · ${q.month}", footer = "数据 $at · 服务端缓存 1 小时; 只有私有仓库计入额度, Windows 2 倍, macOS 10 倍。") {
        // 页内这一行只是读数, 不再可点
        GhQuotaRow(q, null)
        InfoRow("剩余", q.used?.let { "${num((q.included - it).coerceAtLeast(0.0))} 分钟" } ?: "-", tone)
        InfoRow("距重置 (每月 1 日 UTC)", resetIn(q.resetAt))
        InfoRow("计划 · ${q.login}", q.plan)
        InfoRow("公开仓库 (不计费)", q.free?.let { "${num(it)} 分钟" } ?: "-")
        InfoRow("存储 / ${num(q.includedStorageGb)} GB", q.storageGb?.let { "${num(it)} GB" } ?: "-")
        InfoRow("本月已付", q.paid?.let { "$" + String.format(Locale.US, "%.2f", it) } ?: "-", if ((q.paid ?: 0.0) > 0) c.danger else null)
    }
    if (q.days.size >= 2) SettingsGroup("按天 · 计入额度的分钟") {
        Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            LineChart(q.days.map { Point(it.first.takeLast(5), it.second.toFloat()) }, "分钟", nice = true, color = tone)
        }
    }
    SettingsGroup("分仓库 · ${q.repos.size}", footer = "分钟来自账单; 次数准, 失败与平均时长按最近 100 次运行抽样。") {
        if (q.repos.isEmpty()) NoteRow("还没有关注仓库, 在 GitHub 页选择仓库")
        q.repos.forEach { r -> RepoRow(r, q.used) }
    }
    SettingsGroup { ActionRow("刷新", "refresh-cw", onClick = onRefresh) }
}

/** 授权指引 (#780): 标题是认出的令牌与缺的权限, 步骤逐条, 链接直达 GitHub 令牌页。 */
@Composable
private fun AuthHelp(a: GhAuthHelp) {
    val c = Aioa.colors
    val context = LocalContext.current
    SettingsGroup(a.title, footer = "补上之前分钟显示 -, 运行次数与时长照常。") {
        a.steps.forEachIndexed { i, s -> NoteRow("${i + 1}. $s", c.warning) }
        a.links.forEach { (label, url) -> ActionRow(label, "external-link", onClick = { Browser.open(context, url) }) }
    }
}

@Composable
private fun RepoRow(r: GhQuotaRepo, used: Double?) {
    val c = Aioa.colors
    val vis = when (r.private) { true -> "私有"; false -> "公开 · 不计费"; null -> "" }
    val runs = when {
        r.error.isNotEmpty() -> "运行读取失败"
        r.runs == null -> ""
        else -> "运行 ${r.runs} 次" + (if (r.sampled > 0) " · 失败 ${r.failed}/${r.sampled}" else "") + (r.avgMin?.let { " · 平均 ${num(it)} 分" } ?: "")
    }
    val sub = listOf(vis, runs, if (r.mine) "" else "不计入你的额度").filter { it.isNotEmpty() }.joinToString(" · ")
    val share = if (r.private == true && r.minutes != null && used != null && used > 0) (r.minutes / used).toFloat() else null
    KitRow(
        r.repo, sub, value = r.minutes?.let { "${num(it)} 分" } ?: "-", subLines = 2,
        below = { share?.let { TickMeter(listOf(TickPart(it.coerceIn(0f, 1f), c.text)), ticks = METER_TICKS, height = METER_H) } },
    )
}
