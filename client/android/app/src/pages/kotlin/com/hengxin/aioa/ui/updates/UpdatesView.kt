package com.hengxin.aioa.ui.updates

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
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
import com.hengxin.aioa.proto.ReleaseClass
import com.hengxin.aioa.proto.ReleaseFilter
import com.hengxin.aioa.proto.ReleaseTally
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
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.color
import com.hengxin.hxui.kitClickable
import kotlinx.coroutines.launch

// 更新动态页的画法 (#1150, 对照 Web 更新页 #/updates 与 parts.tsx): 无状态, 拉取与缓存在 App 的 UpdatesPage.kt; :ui 截图测试也编这个文件
const val UPDATES_TITLE = "更新动态"
const val UPDATES_SUB = "每个版本改了什么: 版本 → 功能区 → 子类 → 一条, 先更新后修改, 同类按编号从小到大, 一路往下翻到最早的版本"
private const val STAR = "✦"
private const val STAR_ONLY = "✦ 只看亮点"
private const val NONE = "这样筛没有更新, 换一个试试"
private const val SEE_IMG = "看图"
private const val OPEN = "打开"
private const val INDEX = "全部版本"
private const val EMPTY = "还没有更新记录"
private const val AREA_FALLBACK_ICON = "sparkles"
// 四级字号逐级拉开: 功能区 > 子类 > 正文 > 种类标签与编号 (同 Web parts.tsx)
private const val VERSION_SP = 17
private const val AREA_SP = 15
private const val TOPIC_SP = 14
private const val BODY_SP = 15
// 版本的一块是插件与内部源码都能包皮的部位 (#578)
const val POINT_UPDATE_VERSION = "ui.update.version"

// 同 Web parts.tsx 的 AREA_ICON (lucide 名; 组件库没有的图标取近义)
private val AREA_ICON = mapOf(
    "群聊" to "message-square", "云 Agent" to "cloud", "本地 Agent" to "agent", "信息流" to "file-text", "总览" to "layout-dashboard",
    "项目与待办" to "folder", "插件" to "puzzle", "主机与终端" to "square-terminal", "文件与网盘" to "hard-drive", "邮件" to "mail",
    "外观" to "palette", "账号与设置" to "user", "安卓" to "monitor",
)
private val CLASS_TONE = mapOf(ReleaseClass.Update to KitTone.Success, ReleaseClass.Change to KitTone.Warning)
private const val TAG_BG_ALPHA = 0.16f
// 浅色底上语义橙 / 绿作小字太浅, 向正文色混深 (同 Web index.css 的 --aioa-*-text: 橙 55%, 绿 70%)
private val LIGHT_MIX = mapOf(ReleaseClass.Update to 0.30f, ReleaseClass.Change to 0.45f)
private val GUIDE_X = 9.dp
private val LEVEL_INDENT = 18.dp

/** 种类标签 (新增 / 优化 / 修复 / 改进): 色调跟大类走 (更新绿, 修改橙); 更新动态页与新版公告共用。 */
fun releaseKindTag(kind: ReleaseKind): KitTag = KitTag(kind.label, CLASS_TONE.getValue(kind.cls))

/** 大类的文字色 (#2076): 更新绿, 修改橙; 浅色主题混深。 */
@Composable
fun releaseClassColor(cls: ReleaseClass): Color {
    val c = Aioa.colors
    val base = if (cls == ReleaseClass.Update) c.success else c.warning
    return if (c.background.luminance() > 0.5f) lerp(base, c.text, LIGHT_MIX.getValue(cls)) else base
}

/** 种类小标签: 大类色淡底 + 大类色字。 */
@Composable
private fun KindTag(kind: ReleaseKind) = ClassTag(kind.label, kind.cls)

@Composable
private fun ClassTag(text: String, cls: ReleaseClass) {
    val col = releaseClassColor(cls)
    Box(Modifier.clip(RoundedCornerShape(6.dp)).background(col.copy(alpha = TAG_BG_ALPHA)).padding(horizontal = 6.dp, vertical = 1.dp)) { Text(text, col, 11, weight = FontWeight.Medium) }
}

/** 一层的小计: 更新 N · 修改 N (没有的那类不写)。 */
@Composable
private fun TallyText(t: ReleaseTally) {
    val c = Aioa.colors
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        val parts = listOf(ReleaseClass.Update to t.update, ReleaseClass.Change to t.change).filter { it.second > 0 }
        parts.forEachIndexed { i, (cls, n) ->
            if (i > 0) Text("·", c.textSecondary, 12)
            Text("${cls.label} $n", releaseClassColor(cls), 12)
        }
    }
}

/** 树的一行头: 箭头 + (图标) + 名字 + 行尾小计, 点了收起 / 展开。 */
@Composable
private fun BranchHead(open: Boolean, onToggle: () -> Unit, icon: String? = null, tally: ReleaseTally, label: @Composable () -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().kitClickable(scale = 1f, onClick = onToggle).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(if (open) "chevron-down" else "chevron-right", c.textSecondary, 16.dp)
        icon?.let { Icon(it, c.textSecondary, 16.dp) }
        Box(Modifier.weight(1f)) { label() }
        TallyText(tally)
    }
}

/** 子层: 左边一条细引导线连父子, 往右缩进一级。 */
@Composable
private fun Children(content: @Composable () -> Unit) {
    val line = Aioa.colors.border
    Column(
        Modifier.fillMaxWidth().drawBehind { val x = GUIDE_X.toPx(); drawLine(line, Offset(x, 0f), Offset(x, size.height), 1.dp.toPx()) }.padding(start = LEVEL_INDENT),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) { content() }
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

/** 顶部筛选 (#1498 #2076, 同 Web FilterBar): 更新 / 修改, 只看亮点, 功能区; 条数按另外两项筛过之后算, 再点回到全部; 下面一行图例。 */
@Composable
private fun FilterBar(all: List<ReleaseVersion>, f: ReleaseFilter, onChange: (ReleaseFilter) -> Unit) {
    val c = Aioa.colors
    val items = remember(all) { all.flatMap { it.items } }
    val classes = ReleaseClass.entries.filter { k -> items.any { it.kind.cls == k } }
    val areas = RELEASE_AREAS.filter { a -> items.any { it.area == a } }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        KitChips(
            classes, { it == f.cls }, { it.label }, { onChange(f.copy(cls = if (f.cls == it) null else it)) },
            all = "全部", allOn = f.cls == null, onAll = { onChange(f.copy(cls = null)) },
            count = { k -> items.count { it.kind.cls == k && f.copy(cls = null).pass(it) } },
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
        Row(Modifier.padding(horizontal = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            ClassTag("新增", ReleaseClass.Update)
            Text("更新", releaseClassColor(ReleaseClass.Update), 12)
            Spacer(Modifier.width(8.dp))
            ClassTag("优化 · 修复 · 改进", ReleaseClass.Change)
            Text("修改", releaseClassColor(ReleaseClass.Change), 12)
        }
        Text("文字颜色就是大类", c.textSecondary, 11, Modifier.padding(horizontal = 4.dp))
    }
}

/** 一版一张卡 (#1498 #2076): 卡头 版本号 + 日期 + 小计, 点了收起; 卡内 功能区 ▾ → 子类 ▾ → 一条, 细引导线; 最新版全展开, 旧版收起只露小计。 */
@Composable
private fun VersionBlock(v: ReleaseVersion, current: Boolean, modifier: Modifier, onOpen: (String) -> Unit, onImage: (ReleaseItem) -> Unit) {
    val c = Aioa.colors
    // 收起与展开按节点记: 最新版默认全开, 旧版默认收起, 打开旧版后功能区先收着只露小计
    val open = remember(v.day) { mutableStateMapOf<String, Boolean>() }
    fun isOpen(id: String, default: Boolean) = open[id] ?: default
    val vOpen = isOpen("v", current)
    KitBlock(null, modifier) {
        BranchHead(vOpen, { open["v"] = !vOpen }, tally = ReleaseTally.of(v.items)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(v.label, c.text, VERSION_SP, weight = FontWeight.Bold)
                Text(if (current) "${releaseDay(v)} · 当前版本" else releaseDay(v), c.textSecondary, 12)
            }
        }
        if (vOpen) Children {
            releaseGrouped(v.items).forEach { g ->
                val aOpen = isOpen("a:${g.area}", current)
                BranchHead(aOpen, { open["a:${g.area}"] = !aOpen }, AREA_ICON[g.area] ?: AREA_FALLBACK_ICON, g.tally) { Text(g.area, c.text, AREA_SP, weight = FontWeight.SemiBold) }
                if (aOpen) Children {
                    val sub = RELEASE_TOPICS[g.area].orEmpty().isNotEmpty()
                    if (!sub) g.topics.flatMap { it.items }.forEach { ReleaseLine(it, onOpen, onImage) }
                    else g.topics.forEach { t ->
                        val id = "t:${g.area}/${t.topic}"
                        val tOpen = isOpen(id, true)
                        BranchHead(tOpen, { open[id] = !tOpen }, tally = t.tally) { Text(t.topic, c.textSecondary, TOPIC_SP, weight = FontWeight.Medium) }
                        if (tOpen) Children { t.items.forEach { ReleaseLine(it, onOpen, onImage) } }
                    }
                }
            }
        }
    }
}

/** 一条: 种类小标签 + 大类色的一句话 (✦ 亮点) + PR 号; 下面一行 看图 / 打开。 */
@Composable
private fun ReleaseLine(x: ReleaseItem, onOpen: (String) -> Unit, onImage: (ReleaseItem) -> Unit) {
    val c = Aioa.colors
    Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
            Box(Modifier.padding(top = 2.dp)) { KindTag(x.kind) }
            Paragraph(if (x.star) "${x.text} $STAR" else x.text, releaseClassColor(x.kind.cls), BODY_SP, modifier = Modifier.weight(1f))
            Text("#${x.pr}", c.textSecondary, 12, Modifier.padding(top = 3.dp).kitClickable { onOpen(x.url) })
        }
        if (x.img != null || x.openUrl != null) Row(Modifier.padding(start = 44.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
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
