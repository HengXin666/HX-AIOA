package com.hengxin.aioa.ui.settings

import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.R
import com.hengxin.aioa.config.AppearancePrefs
import com.hengxin.aioa.proto.ThemeColor
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.pointerTap
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.AppearanceEditor
import com.hengxin.hxui.HxLook
import com.hengxin.hxui.Icon
import com.hengxin.hxui.Text

private const val ROW_SP = 15
private val CHECK_DP = 18.dp
private const val NAME_SP = 20
private val ART_MAX = 320.dp

/** 外观 → 明暗: 跟随系统 (默认), 浅色, 深色; 选回跟随系统不存。 */
@Composable
private fun ThemeModeSection(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    val now = prefs.themeMode()
    SettingsGroup("明暗", "跟随系统时随手机的深色模式切换。只改本机。") {
        ThemeMode.entries.forEach { m ->
            ChoiceRow(m.icon, m.label, m == now) { setPrefs(prefs.copy(mode = m.key.takeIf { m != ThemeMode.DEFAULT })) }
        }
    }
}

/** 外观: 明暗, 主题与自定义, 材质, 字号 (A1), 聊天样式 (#797), 强调色, 圆角, 密度与恢复默认 (组件库编辑器), 数据图表 (#2478), 议题引用版式 (#1782), 外部链接版式 (#1852), 云 Agent 消息版式 (#1835)。 */
@Composable
fun AppearancePage(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit, onBack: (() -> Unit)?) {
    val themes by PluginTheme.flow.collectAsState()
    val input = prefs.themeInput(themes)
    val appearance = prefs.resolve(isSystemInDarkTheme(), themes)
    val mode = if (appearance.dark) ThemeColor.DARK else ThemeColor.LIGHT
    SettingsPageFrame(SettingsPage.APPEARANCE.title, onBack) {
        ThemeModeSection(prefs, setPrefs)
        // 主题, 自定义三色与对比度, 材质, 字号 (A1, 同 Web 外观页): 都落到 theme / tweak, 经切点 ui.theme.resolve 生效; 三色改的是当前明暗那份
        Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            LookThemeView(input.lookState(mode), input.lookHandler(mode) { pick, tweak, clearAccent ->
                setPrefs(prefs.copy(theme = pick, tweak = tweak, accent = if (clearAccent) null else prefs.accent))
            })
        }
        SettingsGroup("样式", "改动立即生效并保存在本机。") {
            Box(Modifier.fillMaxWidth().padding(16.dp)) {
                AppearanceEditor(appearance) { setPrefs(prefs.with(it)) }
            }
        }
        // 数据图表 (#2478, 切点 ui.settings.data-look): 走势卡的字体, 线条, 颜色, 布局 A / B, 坐标轴; 选回默认不存
        SettingsGroup(DataLooks.TITLE, DataLooks.NOTE) {
            Box(Modifier.fillMaxWidth().padding(16.dp)) {
                DataLookView(HxLook.decode(prefs.hxLook), { setPrefs(prefs.copy(hxLook = DataLooks.keyOf(it))) })
            }
        }
        TopicRefLookSection(prefs, setPrefs)
        ExtLinkSection(prefs, setPrefs)
        TurnLayoutSection(prefs, setPrefs)
        ChatFlowSection(prefs, setPrefs)
        SettingsGroup("背景", "卡片和栏是半透明玻璃, 壁纸会透出来。") { WallpaperSection(prefs, setPrefs) }
    }
}

@Composable
internal fun ChoiceRow(icon: String, title: String, selected: Boolean, onClick: () -> Unit) {
    KitRow(title, lead = { GlassGlyph(icon) }, end = { Box(Modifier.size(CHECK_DP)) { if (selected) Icon(ICON_CHECK, Aioa.colors.accent, CHECK_DP) } }, onClick = onClick)
}

/** 关于: App 图片, 名称与版本, 简介, 仓库地址。 */
@Composable
fun AboutPage(onBack: (() -> Unit)?) {
    val c = Aioa.colors
    val context = LocalContext.current
    val version = remember { appVersion(context) }
    val name = stringResource(R.string.app_name)
    SettingsPageFrame(SettingsPage.ABOUT.title, onBack) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Image(
                painterResource(R.drawable.about_art),
                contentDescription = name,
                modifier = Modifier.widthIn(max = ART_MAX).fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(Aioa.metrics.radius)),
            )
            Text(name, c.text, NAME_SP, weight = FontWeight.SemiBold)
            Text(version, c.textSecondary, ROW_SP)
        }
        SettingsGroup { NoteRow(stringResource(R.string.about_desc)) }
        SettingsGroup {
            InfoRow("版本", version)
            RowDivider(false)
            InfoRow("仓库", stringResource(R.string.about_repo))
        }
    }
}

/** 外观 → 外部链接 (#1852, 同 Web 外观): 四种版式选一个 (默认胶囊), 三个开关 (默认都开), 下面按选中的预览; 选回默认就不存。 */
@Composable
private fun ExtLinkSection(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    val now = com.hengxin.aioa.kit.ExtLinkLook.of(prefs.extLink)
    SettingsGroup("外部链接", "聊天里的网址画成胶囊, 全在本机算, 不发请求; 消息里存的仍是原网址, 点了照旧进内置浏览器。") {
        com.hengxin.aioa.kit.ExtLinkLook.entries.forEach { l ->
            ChoiceRow("link", l.label, l == now) { setPrefs(prefs.copy(extLink = l.key.takeIf { l != com.hengxin.aioa.kit.ExtLinkLook.DEFAULT })) }
        }
        SwitchRow(com.hengxin.aioa.kit.ExtLinkSwitch.TITLE, prefs.extLinkTitle) { setPrefs(prefs.copy(extLinkTitle = it)) }
        SwitchRow(com.hengxin.aioa.kit.ExtLinkSwitch.CARD, prefs.extLinkCard) { setPrefs(prefs.copy(extLinkCard = it)) }
        SwitchRow(com.hengxin.aioa.kit.ExtLinkSwitch.SITE, prefs.extLinkSite) { setPrefs(prefs.copy(extLinkSite = it)) }
        com.hengxin.aioa.kit.KitExtLinkPreview(prefs.extLinkPrefs(), Modifier.fillMaxWidth().padding(16.dp))
    }
}

/** 外观 → 议题引用 (#1782; #1838 同 Web 外观): 版式选一个 (默认 分类 + 短标题), 长按卡内容选一个 (默认只看标题与状态), 下面按选中的预览; 选回默认就不存。 */
@Composable
private fun TopicRefLookSection(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    val now = com.hengxin.aioa.kit.TopicRefLook.of(prefs.topicRef)
    SettingsGroup("议题引用", "聊天里写 议题#号 时的样子, 点了进议题, 长按看议题卡 (不发请求)。") {
        com.hengxin.aioa.kit.TopicRefLook.entries.forEach { l ->
            ChoiceRow("topic", l.label, l == now) { setPrefs(prefs.copy(topicRef = l.key.takeIf { l != com.hengxin.aioa.kit.TopicRefLook.DEFAULT })) }
        }
        val body = com.hengxin.aioa.kit.TopicRefBody.of(prefs.topicRefBody)
        com.hengxin.aioa.kit.TopicRefBody.entries.forEach { b ->
            ChoiceRow("topic-body", "长按卡: ${b.label}", b == body) { setPrefs(prefs.copy(topicRefBody = b.key.takeIf { b != com.hengxin.aioa.kit.TopicRefBody.DEFAULT })) }
        }
        com.hengxin.aioa.kit.KitTopicRefPreview(now, Modifier.fillMaxWidth().padding(16.dp), body)
    }
}

/**
 * 外观 → 云 Agent 消息 (#1835, 切点 ui.settings.turn-layout, 同 Web 外观): 顶到最新 (推荐, 默认) / 原位定位 选一个, 下面两张示意预览, 选中的描边;
 * 选回默认就不存。
 */
@Composable
private fun TurnLayoutSection(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) = com.hengxin.hxui.Point(com.hengxin.aioa.kit.TurnLayouts.PREF_POINT) {
    val now = com.hengxin.aioa.kit.TurnLayout.of(prefs.turn)
    val pick = { l: com.hengxin.aioa.kit.TurnLayout -> setPrefs(prefs.copy(turn = l.key.takeIf { l != com.hengxin.aioa.kit.TurnLayout.DEFAULT })) }
    SettingsGroup(com.hengxin.aioa.kit.TurnLayouts.TITLE, "群里云 Agent 那条消息有新内容时怎么排, 只改本机。") {
        com.hengxin.aioa.kit.TurnLayout.entries.forEach { l ->
            val label = if (l == com.hengxin.aioa.kit.TurnLayout.DEFAULT) "${l.label} (${com.hengxin.aioa.kit.TurnLayouts.RECOMMENDED})" else l.label
            ChoiceRow("message-square", label, l == now) { pick(l) }
        }
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            com.hengxin.aioa.kit.TurnLayout.entries.forEach { l -> com.hengxin.aioa.kit.KitTurnLayoutPreview(l, l == now, Modifier.fillMaxWidth().pointerTap { pick(l) }) }
        }
    }
}

/** 外观 → 群流 (#2340, 同 Web 外观 → 群聊信息 → 群流): 一件事一张卡 (默认, #2340 主人定版) / 逐条; 选回默认就不存。 */
@Composable
private fun ChatFlowSection(prefs: AppearancePrefs, setPrefs: (AppearancePrefs) -> Unit) {
    val now = com.hengxin.aioa.ui.chat.OneCards.flowOf(prefs.chatFlow)
    SettingsGroup("群流", "一件事一张卡: @ Agent 那条下面一张卡, 回复, 回执, 送达, 补充收进卡里; 议题只出变化一行。只改本机。") {
        com.hengxin.aioa.ui.chat.OneCards.FLOWS.forEach { k ->
            ChoiceRow("message-square", com.hengxin.aioa.ui.chat.OneCards.FLOW_TEXT.getValue(k), k == now) {
                setPrefs(prefs.copy(chatFlow = k.takeIf { it != com.hengxin.aioa.ui.chat.OneCards.FLOW_DEFAULT }))
            }
        }
    }
}
