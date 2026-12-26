package com.hengxin.aioa.ui.updates

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.background
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.RELEASE_AREAS
import com.hengxin.aioa.proto.RELEASE_TOPICS
import com.hengxin.aioa.proto.ReleaseFilter
import com.hengxin.aioa.proto.ReleaseItem
import com.hengxin.aioa.proto.ReleaseKind
import com.hengxin.aioa.proto.ReleaseVersion
import com.hengxin.aioa.proto.filterVersions
import com.hengxin.aioa.proto.releaseGrouped
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitImage
import com.hengxin.hxui.KitImageViewer
import com.hengxin.hxui.KitLink
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTagChip
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.color
import com.hengxin.hxui.kitClickable
import kotlinx.coroutines.launch

// 更新动态页的画法 (#1150, 对照 Web 更新页 #/updates 与 parts.tsx): 无状态, 拉取与缓存在 App 的 UpdatesPage.kt; :ui 截图测试也编这个文件
const val UPDATES_TITLE = "更新动态"
const val UPDATES_SUB = "每个版本改了什么: 功能区 → 子类 → 种类, 同类按编号从小到大, 一路往下翻到最早的版本"
private const val STAR = "✦"
private const val STAR_ONLY = "✦ 只看亮点"
private const val NONE = "这样筛没有更新, 换一个试试"
private const val SEE_IMG = "看图"
private const val OPEN = "打开"
private const val STAR_BG_ALPHA = 0.06f
private const val INDEX = "全部版本"
private const val EMPTY = "还没有更新记录"
private const val AREA_FALLBACK_ICON = "sparkles"
// 四级字号逐级拉开: 功能区 > 子类 > 正文 > 种类标签与编号 (同 Web parts.tsx)
private const val AREA_SP = 17
private const val TOPIC_SP = 14
private const val BODY_SP = 15
private val AREA_ICON_SIZE = 20.dp
// 功能区图标 + 间距, 子类与正文的左缘与功能区名字对齐
private val AREA_INDENT = 28.dp
// 版本的一块是插件与内部源码都能包皮的部位 (#578)
const val POINT_UPDATE_VERSION = "ui.update.version"

// 同 Web parts.tsx 的 AREA_ICON (lucide 名; 组件库没有的图标取近义)
private val AREA_ICON = mapOf(
    "群聊" to "message-square", "云 Agent" to "cloud", "本地 Agent" to "agent", "信息流" to "file-text", "总览" to "layout-dashboard",
    "项目与待办" to "folder", "插件" to "puzzle", "主机与终端" to "square-terminal", "文件与网盘" to "hard-drive", "邮件" to "mail",
    "外观" to "palette", "账号与设置" to "user", "安卓" to "monitor",
)
private val KIND_TONE = mapOf(ReleaseKind.Feat to KitTone.Success, ReleaseKind.Fix to KitTone.Warning, ReleaseKind.Perf to KitTone.Primary, ReleaseKind.Other to KitTone.Muted)

/** 种类标签 (新功能 / 优化 / 修复 / 改进): 描边胶囊 + 语义色点, 同 Web Badge; 更新动态页与新版公告共用。 */
fun releaseKindTag(kind: ReleaseKind): KitTag = KitTag(kind.label, KIND_TONE.getValue(kind))

@Composable
private fun KindChip(kind: ReleaseKind) {
    val t = releaseKindTag(kind)
    KitTagChip(t, t.tone.color(Aioa.colors.textSecondary))
}

/** 页面的三态: 读着, 读不到 (没有缓存时), 有数据。 */
sealed interface UpdatesState {
    data object Loading : UpdatesState
    data class Failed(val reason: String) : UpdatesState
    data class Ready(val versions: List<ReleaseVersion>) : UpdatesState
}

/** 一版的日期, 同 Web releaseDate: 2026 年 12 月 19 日。 */
fun releaseDay(v: ReleaseVersion): String = "${v.day.take(4)} 年 ${v.day.substring(5, 7).toInt()} 月 ${v.dayOfMonth} 日"

/**
 * 整页内容 (放在可竖滚的页框里): 当前构建一行; 全部版本 目录 (按月, 点了滚到那月最新一版, 同 Web 左侧目录); 每版一块,
 * 块标题版本号 + 条数, 块内日期, 按功能区分段 (图标 + 名字 + 条数), 每条 种类 + 一句话 + PR 号 (点开 GitHub)。
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun UpdatesBody(state: UpdatesState, build: String, onOpen: (String) -> Unit = {}, onRetry: () -> Unit = {}, loadImage: suspend (String) -> ImageBitmap? = { null }) {
    val c = Aioa.colors
    Paragraph("$build · $UPDATES_SUB", c.textSecondary, 13, modifier = Modifier.padding(horizontal = 4.dp))
    when (state) {
        UpdatesState.Loading -> KitLoading()
        is UpdatesState.Failed -> KitError(state.reason, title = "拉不到更新记录", onRetry = onRetry)
        is UpdatesState.Ready -> if (state.versions.isEmpty()) KitQuiet(EMPTY) else {
            val all = state.versions
            var f by remember { mutableStateOf(ReleaseFilter()) }
            var viewing by remember { mutableStateOf<ReleaseItem?>(null) }
            val versions = remember(all, f) { filterVersions(all, f) }
            val anchors = remember(versions) { versions.associate { it.day to BringIntoViewRequester() } }
            val scope = rememberCoroutineScope()
            FilterBar(all, f) { f = it }
            if (versions.isEmpty()) KitQuiet(NONE) else {
                VersionIndex(versions) { day -> scope.launch { anchors[day]?.bringIntoView() } }
                versions.forEach { v ->
                    Point(POINT_UPDATE_VERSION) { VersionBlock(v, v.day == all.first().day, Modifier.bringIntoViewRequester(anchors.getValue(v.day)), onOpen) { viewing = it } }
                }
                Paragraph("已经到最早的版本 ${versions.last().label} (${releaseDay(versions.last())})", c.textSecondary, 12, modifier = Modifier.padding(horizontal = 4.dp))
            }
            viewing?.let { x -> ImagePeek(x, loadImage) { viewing = null } }
        }
    }
}

/** 全部版本: 折起时一行摘要 (多少版, 最早哪天), 展开按月一行, 点了跳到那月最新一版。 */
@Composable
private fun VersionIndex(versions: List<ReleaseVersion>, onJump: (String) -> Unit) {
    val months = versions.groupBy { it.month }
    KitFold(INDEX, "${versions.size} 版 · 最早 ${versions.last().label}") {
        months.forEach { (month, vs) ->
            KitRow(month, vs.joinToString(" ") { "${it.dayOfMonth} 日" }, value = "${vs.size} 版", subLines = 2, onClick = { onJump(vs.first().day) })
        }
    }
}

/** 顶部筛选 (#1498, 同 Web FilterBar): 种类, 只看亮点, 功能区; 条数按另外两项筛过之后算, 再点回到全部。 */
@Composable
private fun FilterBar(all: List<ReleaseVersion>, f: ReleaseFilter, onChange: (ReleaseFilter) -> Unit) {
    val items = remember(all) { all.flatMap { it.items } }
    val kinds = ReleaseKind.entries.filter { k -> items.any { it.kind == k } }
    val areas = RELEASE_AREAS.filter { a -> items.any { it.area == a } }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        KitChips(
            kinds, { it == f.kind }, { it.label }, { onChange(f.copy(kind = if (f.kind == it) null else it)) },
            all = "全部", allOn = f.kind == null, onAll = { onChange(f.copy(kind = null)) },
            count = { k -> items.count { it.kind == k && f.copy(kind = null).pass(it) } },
        )
        KitChips(
            listOf(STAR_ONLY), { f.star }, { it }, { onChange(f.copy(star = !f.star)) },
            count = { items.count { it.star && f.copy(star = false).pass(it) } },
        )
        KitChips(
            areas, { it == f.area }, { it }, { onChange(f.copy(area = if (f.area == it) null else it)) },
            all = "全部功能区", allOn = f.area == null, onAll = { onChange(f.copy(area = null)) },
            count = { a -> items.count { it.area == a && f.copy(area = null).pass(it) } }, icon = { AREA_ICON[it] ?: AREA_FALLBACK_ICON },
        )
    }
}

/** 一版 (#1498): 功能区一段 (图标 + 粗体名字 + 条数), 段内子类小标题, 子类内种类标签成组, 同种类每条独立成段, 按 PR 号从小到大。 */
@Composable
private fun VersionBlock(v: ReleaseVersion, current: Boolean, modifier: Modifier, onOpen: (String) -> Unit, onImage: (ReleaseItem) -> Unit) {
    val c = Aioa.colors
    KitBlock(v.label, modifier, icon = "megaphone", count = v.items.size) {
        Text(if (current) "${releaseDay(v)} · 当前版本" else releaseDay(v), c.textSecondary, 12)
        releaseGrouped(v.items).forEach { g ->
            Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(AREA_ICON[g.area] ?: AREA_FALLBACK_ICON, c.text, AREA_ICON_SIZE)
                    Text(g.area, c.text, AREA_SP, weight = FontWeight.Bold)
                    Text(g.count.toString(), c.textSecondary, 13)
                }
                val sub = RELEASE_TOPICS[g.area].orEmpty().isNotEmpty()
                g.topics.forEach { t ->
                    Column(Modifier.padding(start = AREA_INDENT), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        if (sub) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(t.topic, c.text, TOPIC_SP, weight = FontWeight.SemiBold)
                            Text(t.count.toString(), c.textSecondary, 12)
                        }
                        t.kinds.forEach { run ->
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                KindChip(run.kind)
                                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                    run.items.forEach { ReleaseLine(it, onOpen, onImage) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ReleaseLine(x: ReleaseItem, onOpen: (String) -> Unit, onImage: (ReleaseItem) -> Unit) {
    val c = Aioa.colors
    val box = if (x.star) Modifier.clip(RoundedCornerShape(6.dp)).background(c.accent.copy(alpha = STAR_BG_ALPHA)).padding(horizontal = 6.dp, vertical = 4.dp) else Modifier
    Column(Modifier.fillMaxWidth().then(box), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
            Paragraph(if (x.star) "${x.text} $STAR" else x.text, c.text, BODY_SP, modifier = Modifier.weight(1f))
            Text("#${x.pr}", c.textSecondary, 12, Modifier.padding(top = 3.dp).kitClickable { onOpen(x.url) })
        }
        if (x.img != null || x.openUrl != null) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            if (x.img != null) KitLink(SEE_IMG, { onImage(x) })
            x.openUrl?.let { u -> KitLink(OPEN, { onOpen(u) }) }
        }
    }
}

/** 点 看图: 这时才去 GitHub 图床取 (App 直连, 不经服务端), 全屏看, 点空白或返回关。 */
@Composable
private fun ImagePeek(x: ReleaseItem, load: suspend (String) -> ImageBitmap?, onClose: () -> Unit) {
    val src = x.img ?: return
    val got by produceState<Pair<ImageBitmap?, Boolean>>(null to false, src) { value = load(src) to true }
    KitImageViewer(listOf(KitImage(got.first, x.text, failed = got.second && got.first == null)), onClose = onClose)
}
