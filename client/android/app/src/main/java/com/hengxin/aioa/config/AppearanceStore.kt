package com.hengxin.aioa.config

import android.content.Context
import android.content.res.Configuration
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Appearance
import com.hengxin.aioa.kit.APPEARANCE_RADIUS_DEFAULT
import com.hengxin.aioa.kit.TopicRefBody
import com.hengxin.aioa.kit.TopicRefLook
import com.hengxin.aioa.kit.TurnLayout
import com.hengxin.hxui.ChatLook
import com.hengxin.hxui.HxLook
import com.hengxin.aioa.proto.ThemeDef
import com.hengxin.aioa.proto.ThemeModel
import com.hengxin.aioa.proto.ThemeTweak
import com.hengxin.aioa.ui.settings.ThemeInput
import com.hengxin.aioa.ui.settings.ThemeMode
import com.hengxin.aioa.ui.settings.withTheme
import org.json.JSONObject
import java.io.File

// 默认不铺壁纸: HX-UI-KT 实色皮 (#1107), 壁纸改为设置里的可选项
const val WALL_DEFAULT = "none"
const val WALL_DIM_DEFAULT = 35
// 安卓没选过聊天样式时的默认: 静 v5 (#2574); 库 ChatLook.DEFAULT 与 Web 默认仍是 QQ (#803)
val CHAT_LOOK_APP = ChatLook.Still
// HX-UI-KT 之前的默认壁纸 (琉璃内置渐变)
private const val LEGACY_WALL = "liuli"
// #533 之前的默认圆角 (库 DEFAULT_RADIUS): 没有 KEY_RADIUS_V 标记的旧文件里存的 16 当作没改过, 换成现在的默认
private const val LEGACY_RADIUS = 16


/** 系统此刻是不是夜间模式 (不在 Compose 里时用; Compose 里用 isSystemInDarkTheme)。 */
fun Context.systemDark(): Boolean = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

/** 用户的外观设置, 只存相对默认值的覆盖。 */
data class AppearancePrefs(
    // 明暗 (ThemeMode 的 key, 同 Web 主题模式 system / light / dark); null = 没选过, 跟随系统
    val mode: String? = null,
    val accent: Int? = null,
    // 默认同 Web (HX-UI --radius 12, design/theme.json appearance.radiusDefault, #533)
    val radius: Int = APPEARANCE_RADIUS_DEFAULT,
    val compact: Boolean = false,
    // 新外壳 (侧栏 + 顶部标签, 无底栏, #121); 默认开, 只在手机宽度生效; 关掉回到底部五栏 (过渡期保留)
    val newShell: Boolean = true,
    // 壁纸: 内置 id / none / custom; 压暗百分比; 模糊半径 dp
    val wallpaper: String = WALL_DEFAULT,
    val wallDim: Int = WALL_DIM_DEFAULT,
    val wallBlur: Int = 0,
    // 聊天消息行排法 (#797, 与 Web 外观的 chat 同名同值 qq / multica / still); null = 没选过, 按 App 默认 CHAT_LOOK_APP (静, #2574)
    val chat: String? = null,
    // 正文里 议题#号 的版式 (#1782, 与 Web 外观的 topicRef 同名同值 tag / dot / pill / compact / link); null = 默认 (#1838 起 分类 + 短标题)
    val topicRef: String? = null,
    // 长按议题卡显不显示内容 (#1838, 与 Web 外观的 topicRefBody 同名同值 off / local); null = 默认只看标题与状态
    val topicRefBody: String? = null,
    // 云 Agent 群消息版式 (#1835, 与 Web 外观的 turn 同名同值 latest / locate, 切点 ui.settings.turn-layout); null = 默认 顶到最新
    val turn: String? = null,
    // 正文里外部链接的版式 (#1852, 与 Web 外观的 extLink 同名同值 pill / compact / link / raw); null = 默认胶囊
    val extLink: String? = null,
    // 三个开关 (与 Web 同名同值, 默认都开, 只存关掉的): 胶囊带本机标题, 长按显示链接详情, 本站链接画成站内胶囊
    val extLinkTitle: Boolean = true,
    val extLinkCard: Boolean = true,
    val extLinkSite: Boolean = true,
    // 群流排法 (#2340, 与 Web 外观的 chatFlow 同名同值 event / card): card 一件事一张卡 (默认, 主人定版), event 逐条; null = 默认一件事一张卡
    val chatFlow: String? = null,
    // 主题 (方案 v5 A1, 与 Web 外观的 theme / tweak 同名同形): 深浅各选的主题运行时 id (<插件 id>--<主题 id>, 来自 /plugin-contrib/themes), null = core: 默认主题;
    // tweak = 基于当前主题的用户层 (三色, 对比度, 材质, 字号), 切点 ui.theme.resolve 的 tweak 入参, 主题升级不丢
    val theme: Map<String, String>? = null,
    val tweak: ThemeTweak? = null,
    // 数据图表外观 (#2478, HX-UI-KT HxLook): 字体, 线条风格, 线条颜色, 走势卡布局 A / B, 坐标轴; 存 HxLook.encode 的一行串, null = 库默认
    val hxLook: String? = null,
) {
    /** 生效的外链版式与开关, App 根上给 LocalExtLinkPrefs。 */
    fun extLinkPrefs() = com.hengxin.aioa.kit.ExtLinkPrefs(com.hengxin.aioa.kit.ExtLinkLook.of(extLink), extLinkTitle, extLinkCard, extLinkSite)

    /** 主题的三样输入 (切点 ui.theme.resolve), catalog 是已启用的主题插件。 */
    fun themeInput(catalog: Map<String, ThemeDef>) = ThemeInput(theme, tweak, catalog)

    /** 生效的明暗: 选过的照用, 没选过跟随系统。 */
    fun themeMode(): ThemeMode = ThemeMode.of(mode)

    // 深浅两套都由 seed 主题合成 (A1, 同 Web), 强调色叠在 seed 上; systemDark = 系统此刻是不是夜间模式。
    // 不传只留给 app/src/debug 的截图演示页: link-shot / notify-shot 把它套在 base 上同编, 只能用两边都有的 resolve(), 按深色画
    fun resolve(systemDark: Boolean = true, catalog: Map<String, ThemeDef> = emptyMap()) = Appearance(
        dark = themeMode().dark(systemDark),
        accent = accent?.let { Color(it) },
        radius = radius.dp,
        compact = compact,
        chat = chatLook(),
        hxLook = HxLook.decode(hxLook),
    ).withTheme(themeInput(catalog))

    /** 生效的聊天样式: 选过的照用, 没选过是 App 默认 (静), 不是库的 ChatLook.DEFAULT (QQ, 库与 Web 的默认)。 */
    fun chatLook(): ChatLook = chat?.let { ChatLook.of(it) } ?: CHAT_LOOK_APP

    // 选的等于 App 默认 (静) 不存, 以后默认变了跟着变; QQ / Multica 明确存下
    fun with(a: Appearance) = copy(
        accent = a.accent?.toArgb(), radius = a.radius.value.toInt(), compact = a.compact,
        chat = a.chat.takeIf { it != CHAT_LOOK_APP }?.key,
    )
}

object AppearanceStore {
    private const val FILE_NAME = "appearance.json"
    private const val KEY_MODE = "mode"
    private const val KEY_ACCENT = "accent"
    private const val KEY_RADIUS = "radius"
    private const val KEY_COMPACT = "compact"
    private const val KEY_NEW_SHELL = "newShell"
    private const val KEY_WALL = "wallpaper"
    private const val KEY_WALL_DIM = "wallDim"
    private const val KEY_WALL_BLUR = "wallBlur"
    private const val KEY_CHAT = "chat"
    private const val KEY_TOPIC_REF = "topicRef"
    private const val KEY_TOPIC_REF_BODY = "topicRefBody"
    private const val KEY_TURN = "turn"
    private const val KEY_EXT_LINK = "extLink"
    private const val KEY_EXT_LINK_TITLE = "extLinkTitle"
    private const val KEY_EXT_LINK_CARD = "extLinkCard"
    private const val KEY_EXT_LINK_SITE = "extLinkSite"
    private const val KEY_CHAT_FLOW = "chatFlow"
    private const val KEY_THEME = "theme"
    private const val KEY_TWEAK = "tweak"
    private const val KEY_HX_LOOK = "hxLook"
    // HX-UI-KT 迁移标记 (#1107): 没有它的旧文件里那张默认琉璃壁纸换成不铺, 自己选过的壁纸保留
    private const val KEY_HXKT = "hxkt"
    // 默认圆角改 12 的迁移标记 (#533): 旧版每次都存 radius, 存的 16 分不清是默认还是自己选的, 按默认算
    private const val KEY_RADIUS_V = "radiusV"

    fun load(context: Context): AppearancePrefs {
        val o = JsonFile.read(file(context)) ?: return AppearancePrefs()
        val d = AppearancePrefs()
        return AppearancePrefs(
            mode = o.optString(KEY_MODE).takeIf { k -> ThemeMode.entries.any { it.key == k && it != ThemeMode.DEFAULT } },
            accent = if (o.has(KEY_ACCENT)) o.getInt(KEY_ACCENT) else null,
            radius = o.optInt(KEY_RADIUS, d.radius).let { r -> if (!o.has(KEY_RADIUS_V) && r == LEGACY_RADIUS) d.radius else r },
            compact = o.optBoolean(KEY_COMPACT, d.compact),
            newShell = o.optBoolean(KEY_NEW_SHELL, d.newShell),
            wallpaper = o.optString(KEY_WALL, d.wallpaper).let { w -> if (!o.has(KEY_HXKT) && w == LEGACY_WALL) d.wallpaper else w },
            wallDim = o.optInt(KEY_WALL_DIM, d.wallDim),
            wallBlur = o.optInt(KEY_WALL_BLUR, d.wallBlur),
            chat = o.optString(KEY_CHAT).takeIf { k -> ChatLook.entries.any { it.key == k } },
            topicRef = o.optString(KEY_TOPIC_REF).takeIf { k -> TopicRefLook.entries.any { it.key == k } },
            topicRefBody = o.optString(KEY_TOPIC_REF_BODY).takeIf { k -> TopicRefBody.entries.any { it.key == k } },
            turn = o.optString(KEY_TURN).takeIf { k -> TurnLayout.entries.any { it.key == k } },
            extLink = o.optString(KEY_EXT_LINK).takeIf { k -> com.hengxin.aioa.kit.ExtLinkLook.entries.any { it.key == k } },
            extLinkTitle = o.optBoolean(KEY_EXT_LINK_TITLE, true),
            extLinkCard = o.optBoolean(KEY_EXT_LINK_CARD, true),
            extLinkSite = o.optBoolean(KEY_EXT_LINK_SITE, true),
            chatFlow = o.optString(KEY_CHAT_FLOW).takeIf { it in com.hengxin.aioa.ui.chat.OneCards.FLOWS && it != com.hengxin.aioa.ui.chat.OneCards.FLOW_DEFAULT },
            theme = ThemeModel.pick(o.optJSONObject(KEY_THEME)),
            tweak = ThemeModel.tweak(o.optJSONObject(KEY_TWEAK)).first.takeUnless { it.empty },
            hxLook = o.optString(KEY_HX_LOOK).ifEmpty { null },
        )
    }

    fun save(context: Context, p: AppearancePrefs) {
        val o = JSONObject().put(KEY_RADIUS, p.radius).put(KEY_COMPACT, p.compact).put(KEY_NEW_SHELL, p.newShell)
            .put(KEY_WALL, p.wallpaper).put(KEY_WALL_DIM, p.wallDim).put(KEY_WALL_BLUR, p.wallBlur).put(KEY_HXKT, true).put(KEY_RADIUS_V, 1)
        p.mode?.let { o.put(KEY_MODE, it) }
        p.accent?.let { o.put(KEY_ACCENT, it) }
        p.chat?.let { o.put(KEY_CHAT, it) }
        p.topicRef?.let { o.put(KEY_TOPIC_REF, it) }
        p.topicRefBody?.let { o.put(KEY_TOPIC_REF_BODY, it) }
        p.turn?.let { o.put(KEY_TURN, it) }
        p.extLink?.let { o.put(KEY_EXT_LINK, it) }
        if (!p.extLinkTitle) o.put(KEY_EXT_LINK_TITLE, false)
        if (!p.extLinkCard) o.put(KEY_EXT_LINK_CARD, false)
        if (!p.extLinkSite) o.put(KEY_EXT_LINK_SITE, false)
        p.chatFlow?.let { o.put(KEY_CHAT_FLOW, it) }
        p.theme?.let { o.put(KEY_THEME, ThemeModel.pickJson(it)) }
        p.tweak?.let { o.put(KEY_TWEAK, ThemeModel.tweakJson(it)) }
        p.hxLook?.let { o.put(KEY_HX_LOOK, it) }
        JsonFile.write(file(context), o)
    }

    private fun file(context: Context) = File(context.filesDir, FILE_NAME)
}
