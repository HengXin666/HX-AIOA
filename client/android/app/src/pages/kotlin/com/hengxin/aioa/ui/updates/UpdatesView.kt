package com.hengxin.aioa.ui.updates

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ReleaseItem
import com.hengxin.aioa.proto.ReleaseKind
import com.hengxin.aioa.proto.ReleaseVersion
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.Icon
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitFold
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Paragraph
import com.hengxin.hxui.Point
import com.hengxin.hxui.Text
import com.hengxin.hxui.kitClickable
import com.hengxin.hxui.textColor
import kotlinx.coroutines.launch

// 更新动态页的画法 (#1150, 对照 Web 更新页 #/updates 与 parts.tsx): 无状态, 拉取与缓存在 App 的 UpdatesPage.kt; :ui 截图测试也编这个文件
const val UPDATES_TITLE = "更新动态"
const val UPDATES_SUB = "每个版本改了什么, 按功能区分组, 一路往下翻到最早的版本"
private const val INDEX = "全部版本"
private const val EMPTY = "还没有更新记录"
private const val AREA_FALLBACK_ICON = "sparkles"
// 种类一列等宽 (最长 新功能), 每条的正文左缘对齐
private val KIND_W = 40.dp
// 版本的一块是插件与内部源码都能包皮的部位 (#578)
const val POINT_UPDATE_VERSION = "ui.update.version"

// 同 Web parts.tsx 的 AREA_ICON (lucide 名; 组件库没有的图标取近义)
private val AREA_ICON = mapOf(
    "群聊" to "message-square", "云 Agent" to "cloud", "本地 Agent" to "bot", "信息流" to "file-text", "总览" to "layout-dashboard",
    "项目与待办" to "folder", "插件" to "puzzle", "主机与终端" to "square-terminal", "文件与网盘" to "hard-drive", "邮件" to "mail",
    "外观" to "palette", "账号与设置" to "user", "安卓" to "monitor",
)
private val KIND_TONE = mapOf(ReleaseKind.Feat to KitTone.Success, ReleaseKind.Fix to KitTone.Warning, ReleaseKind.Perf to KitTone.Primary, ReleaseKind.Other to KitTone.Muted)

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
fun UpdatesBody(state: UpdatesState, build: String, onOpen: (String) -> Unit = {}, onRetry: () -> Unit = {}) {
    val c = Aioa.colors
    Paragraph("$build · $UPDATES_SUB", c.textSecondary, 13, modifier = Modifier.padding(horizontal = 4.dp))
    when (state) {
        UpdatesState.Loading -> KitLoading()
        is UpdatesState.Failed -> KitError(state.reason, title = "拉不到更新记录", onRetry = onRetry)
        is UpdatesState.Ready -> if (state.versions.isEmpty()) KitQuiet(EMPTY) else {
            val versions = state.versions
            val anchors = remember(versions) { versions.associate { it.day to BringIntoViewRequester() } }
            val scope = rememberCoroutineScope()
            VersionIndex(versions) { day -> scope.launch { anchors[day]?.bringIntoView() } }
            versions.forEach { v ->
                Point(POINT_UPDATE_VERSION) { VersionBlock(v, Modifier.bringIntoViewRequester(anchors.getValue(v.day)), onOpen) }
            }
            Paragraph("已经到最早的版本 ${versions.last().label} (${releaseDay(versions.last())})", c.textSecondary, 12, modifier = Modifier.padding(horizontal = 4.dp))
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

@Composable
private fun VersionBlock(v: ReleaseVersion, modifier: Modifier, onOpen: (String) -> Unit) {
    val c = Aioa.colors
    KitBlock(v.label, modifier, icon = "megaphone", count = v.items.size) {
        Text(releaseDay(v), c.textSecondary, 12)
        v.byArea.forEach { (area, items) ->
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(AREA_ICON[area] ?: AREA_FALLBACK_ICON, c.textSecondary, 16.dp)
                    Text(area, c.text, 13, weight = FontWeight.Medium)
                    Text(items.size.toString(), c.textSecondary, 12)
                }
                items.forEach { ReleaseLine(it, onOpen) }
            }
        }
    }
}

@Composable
private fun ReleaseLine(x: ReleaseItem, onOpen: (String) -> Unit) {
    val c = Aioa.colors
    Row(Modifier.fillMaxWidth().padding(start = 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
        Text(x.kind.label, KIND_TONE.getValue(x.kind).textColor(c.textSecondary), 12, Modifier.widthIn(min = KIND_W).padding(top = 2.dp), FontWeight.Medium)
        Paragraph(x.text, c.text, 13, modifier = Modifier.weight(1f))
        Text("#${x.pr}", c.textSecondary, 12, Modifier.padding(top = 2.dp).kitClickable { onOpen(x.url) })
    }
}
