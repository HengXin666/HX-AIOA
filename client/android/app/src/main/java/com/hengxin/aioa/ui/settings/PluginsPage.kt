package com.hengxin.aioa.ui.settings

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable
import com.hengxin.aioa.ui.pview.PluginPageNav
import com.hengxin.aioa.ui.pview.PluginPageRoute
import com.hengxin.aioa.ui.pview.PluginSlotPage
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.SLOT_APP_PAGE
import com.hengxin.aioa.ui.pview.SlotMount
import com.hengxin.aioa.ui.pview.findPage
import com.hengxin.aioa.ui.pview.rememberMounts
import com.hengxin.aioa.ui.pview.rememberViews
import kotlinx.coroutines.launch

private const val BODY_SP = 13
private const val COMPAT_OK = "ok"
private const val MAX_ROW_TAGS = 3

/**
 * 插件市场 (#203, 对照 Web Market.tsx): 搜索框 + 分类 chip + 平台 / 特性 / 状态 chip + 列表; 点开一项进详情。openGroup 用来安装后直接进群。
 * 顶上 "插件页面" 是插槽 app.page 的挂载清单 (#214, 只有声明), 点开是 KitPage 子页, 才取那一个界面; 深链 / 通知经 PluginPageNav.open 带子路径打开。
 */
@Composable
fun PluginsPage(onBack: (() -> Unit)?, send: PluginSend = { _, _ -> false }, views: PluginViews? = null, openGroup: (String) -> Unit) {
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    // app.page 子页: 挂载 id (+ 插件, 深链带了才有) 与子路径 ctx.path (默认空)
    var pageId by rememberSaveable { mutableStateOf<String?>(null) }
    var pagePlugin by rememberSaveable { mutableStateOf<String?>(null) }
    var pagePath by rememberSaveable { mutableStateOf("") }
    val pv = rememberViews(views)
    // 入口列表只读挂载清单 (不渲染界面), 点进子页才取那一个界面
    val pages = rememberMounts(SLOT_APP_PAGE)
    val wanted by PluginPageNav.pending.collectAsState()
    LaunchedEffect(wanted) {
        PluginPageNav.take()?.let { r -> openId = null; pageId = r.mount; pagePlugin = r.plugin; pagePath = r.path }
    }
    val page = pageId?.let { findPage(pages, PluginPageRoute(pagePlugin, it, pagePath)) }
    if (page != null) {
        val close = { pageId = null; pagePlugin = null; pagePath = "" }
        BackHandler(onBack = close)
        PluginSlotPage(page, pv, close, pagePath)
        return
    }
    var sources by rememberSaveable { mutableStateOf(false) }
    // 安装 / 卸载后列表要重拉
    var version by remember { mutableStateOf(0) }
    var filter by remember { mutableStateOf(MarketFilter()) }
    val id = openId
    if (id != null) {
        BackHandler { openId = null }
        PluginDetailPage(id, { openId = null }, { version++ }, openGroup, send, pv)
        return
    }
    if (sources) {
        BackHandler { sources = false }
        MarketSourcesPage({ sources = false; version++ })
        return
    }
    val api = PluginApi(LocalContext.current)
    val scope = rememberCoroutineScope()
    var market by remember { mutableStateOf<PluginMarket?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var dev by remember { mutableStateOf<Boolean?>(null) }
    // 收到 plugin_update (放行, 撤销, 启用, 换版本) 就重拉
    val pushed by PluginEvents.rev.collectAsState()
    val compat by PluginEvents.compat.collectAsState()
    LaunchedEffect(version, pushed) {
        api.list().onSuccess { market = it; error = it.warn }.onFailure { error = it.message }
        if (market?.admin == true) api.devMode().onSuccess { dev = it.first }
    }
    val c = Aioa.colors
    SettingsPageFrame(SettingsPage.PLUGINS.title, onBack) {
        Paragraph("插件把一种玩法打包分发: 一个群 + 一个群 Agent (提示词) + 一个工作台面板, 数据归启用它的账号。不在手机上运行代码, 群 Agent 由你自己机器上的 agent harness 或云端来跑。", c.textSecondary, BODY_SP)
        if (pages.isNotEmpty()) PluginPagesGroup(pages) { pageId = it.id; pagePlugin = it.plugin; pagePath = "" }
        compat?.takeIf { it.level != COMPAT_OK }?.let { SettingsGroup { NoteRow(it.msg ?: "建议更新 App", if (it.limited) c.danger else c.textSecondary) } }
        error?.let { SettingsGroup { NoteRow(it, c.danger) } }
        val items = market?.items
        when {
            items == null && error == null -> Paragraph("加载中...", c.textSecondary, BODY_SP)
            items.isNullOrEmpty() -> if (error == null) Paragraph("市场里还没有插件", c.textSecondary, BODY_SP)
            else -> {
                MarketFilters(filter, market?.admin == true) { filter = it }
                val shown = filterPlugins(items, filter)
                if (shown.isEmpty()) SettingsGroup { ActionRow("没有符合条件的插件, 清除筛选", "x") { filter = MarketFilter(plats = emptySet()) } }
                val (devs, rest) = shown.partition { it.dev }
                if (devs.isNotEmpty()) PluginGroup("开发中", devs) { openId = it }
                if (rest.isNotEmpty()) PluginGroup(if (devs.isEmpty()) null else "市场", rest) { openId = it }
            }
        }
        if (market?.admin == true) {
            SettingsGroup(footer = "加别的 GitHub 仓库作为市场。第三方插件同样要逐个放行, 不能用官方命名空间, 不能带服务端代码。私有源可以整源信任。") {
                ActionRow("市场源", "globe") { sources = true }
            }
        }
        dev?.let { on ->
            SettingsGroup("开发模式", "只在你自己的账号上试本地插件 (不带服务端代码), 别人看不到。用 tools/plugin-dev.mjs 把插件目录传上来; 关掉时开发插件全部撤掉。") {
                SwitchRow("开发模式", on) { next ->
                    scope.launch { api.setDevMode(next).onSuccess { dev = next; version++ }.onFailure { error = it.message } }
                }
            }
        }
    }
}

/** 搜索框 + 三排 chip: 分类 (单选), 平台与特性 (多选), 状态 (单选, 后两个只给管理员)。 */
@Composable
private fun MarketFilters(f: MarketFilter, admin: Boolean, set: (MarketFilter) -> Unit) {
    val c = Aioa.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(12.dp)).background(c.surface).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon("search", c.textSecondary, 17.dp)
            Box(Modifier.weight(1f)) {
                if (f.q.isEmpty()) Text("搜索名字, 简介, 标签", c.textSecondary, 14)
                BasicTextField(f.q, { set(f.copy(q = it)) }, Modifier.fillMaxWidth(), singleLine = true, textStyle = TextStyle(color = c.text, fontSize = 14.sp), cursorBrush = SolidColor(c.accent))
            }
            if (f.q.isNotEmpty()) Icon("x", c.textSecondary, 16.dp, Modifier.clip(RoundedCornerShape(6.dp)).pressable { set(f.copy(q = "")) })
        }
        ChipLine {
            Chip("全部分类", f.cat == null) { set(f.copy(cat = null)) }
            PLUGIN_CATEGORIES.forEach { cat -> Chip(cat, f.cat == cat) { set(f.copy(cat = if (f.cat == cat) null else cat)) } }
        }
        ChipLine {
            CLIENT_LABELS.forEach { (k, label) -> Chip(label, k in f.plats) { set(f.copy(plats = toggle(f.plats, k))) } }
            PLUGIN_FEATS.forEach { (k, label) -> Chip(label, k in f.feats) { set(f.copy(feats = toggle(f.feats, k))) } }
        }
        ChipLine {
            Chip("全部状态", f.state == null) { set(f.copy(state = null)) }
            PLUGIN_STATES.filterKeys { admin || it !in ADMIN_STATES }.forEach { (k, label) -> Chip(label, f.state == k) { set(f.copy(state = if (f.state == k) null else k)) } }
        }
    }
}

/** 插槽 app.page 的入口: 每个挂载一行 (图标, 标题, 摘要)。 */
@Composable
private fun PluginPagesGroup(pages: List<SlotMount>, open: (SlotMount) -> Unit) {
    SettingsGroup("插件页面") {
        pages.forEachIndexed { i, m ->
            if (i > 0) RowDivider()
            ActionRow(m.title, m.icon ?: "puzzle", m.summary.orEmpty()) { open(m) }
        }
    }
}

private fun toggle(s: Set<String>, k: String): Set<String> = if (k in s) s - k else s + k

@Composable
private fun ChipLine(content: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) { content() }
}

@Composable
private fun PluginGroup(title: String?, list: List<PluginEntry>, open: (String) -> Unit) {
    SettingsGroup(title) { list.forEachIndexed { i, p -> if (i > 0) RowDivider(); PluginTile(p) { open(p.id) } } }
}

@Composable
private fun PluginTile(p: PluginEntry, onClick: () -> Unit) {
    val c = Aioa.colors
    // 一行一条: 图标, 名字与版本, 简介两行, 分类与标签, 分面摘要; 右边状态标签
    val state: Pair<String, Color>? = when {
        p.foreign -> "别人开发中" to c.textSecondary
        p.dev -> "开发中" to c.accent
        p.outdated -> "可更新到 v${p.allowed?.version}" to c.accent
        p.installed != null -> "已安装" to c.success
        p.enabled -> "已启用" to c.success
        p.allowed == null -> "待放行" to c.textSecondary
        else -> null
    }
    val tags = (p.category + p.tags.take(MAX_ROW_TAGS).map { "#$it" }).joinToString("  ")
    val meta = (facetBits(facetsOf(p)) + listOfNotNull(p.sourceName?.let { "来自 $it" })).joinToString(" · ")
    Row(Modifier.fillMaxWidth().pressable(onClick).padding(horizontal = 16.dp, vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        PluginIcon(p.icon, p.iconUrl)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.weight(1f, fill = false)) { Text(p.name, c.text, 15, weight = FontWeight.Medium) }
                Text("v${p.installed?.version ?: p.version}", c.textSecondary, 12)
            }
            if (p.summary.isNotEmpty()) Text(p.summary, c.textSecondary, 13, maxLines = 2)
            if (tags.isNotEmpty()) Text(tags, c.accent, 12)
            if (meta.isNotEmpty()) Text(meta, c.textSecondary, 11)
        }
        state?.let { (t, tone) -> SoftTag(t, tone) }
    }
}
