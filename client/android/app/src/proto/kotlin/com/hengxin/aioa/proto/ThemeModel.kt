package com.hengxin.aioa.proto

import org.json.JSONArray
import org.json.JSONObject

// 主题插件 (hxTheme 1) 与用户层在安卓上的模型, 字段名同协议 plugin-theme.ts / theme-resolve.ts (Web 外观的 theme / tweak 同名);
// 主题来自 /plugin-contrib/themes (服务端已用 parseThemeFile 解析), 原样主题文件 (样例) 缺的 locked 在这里按协议补算

/** 壁纸 (同协议 ThemeWallpaper); 缺的键取协议默认。 */
data class ThemeWall(val region: String, val src: String, val fit: String, val position: String, val opacity: Double, val blur: Double, val overlay: String?, val overlayOpacity: Double)

/** 一个模式: 14 seed, 派生令牌覆盖, 代码高亮, 壁纸, 锁定的语义色。 */
data class ThemeModeDef(val seeds: Map<String, String>, val overrides: Map<String, String>, val syntax: Map<String, String>, val wallpaper: ThemeWall?, val locked: List<String>)

/** 一套主题 (同协议 HxTheme), light 可以没有 (仅深色)。 */
data class ThemeDef(val id: String, val name: String, val author: String?, val extends: String?, val material: String, val fonts: Map<String, String>, val tokens: Map<String, Double>, val dark: ThemeModeDef, val light: ThemeModeDef?) {
    fun mode(m: String): ThemeModeDef? = if (m == ThemeColor.DARK) dark else light
}

/** 用户层三色 (背景 / 前景 / 强调色)。 */
data class ThemeColors3(val bg: String, val fg: String, val accent: String)

/** 用户层 (切点 ui.theme.resolve 的 tweak 入参, 同协议 ThemeTweak): 基于当前主题的微调, 主题升级不丢。 */
data class ThemeTweak(
    val colors: Map<String, ThemeColors3>? = null,
    val contrast: Double? = null,
    val material: String? = null,
    val tokens: Map<String, Double>? = null,
    val wallpaper: Boolean? = null,
    val overlayOpacity: Double? = null,
    val fonts: Map<String, String>? = null,
    val size: Int? = null,
) {
    val empty: Boolean get() = this == ThemeTweak()
}

object ThemeModel {
    /** 同协议 THEME_MATERIALS, DEFAULT_MATERIAL。 */
    val MATERIALS = listOf("flat", "paper", "glass", "relief", "solid")
    const val DEFAULT_MATERIAL = "flat"
    val FONTS_UI = listOf("inter", "noto", "system", "mono")
    val FONTS_CODE = listOf("mono", "system")
    /** 同协议 THEME_NUM_TOKENS: 材质数值令牌白名单与范围, 越界钳制。 */
    val NUM_TOKENS: Map<String, ClosedFloatingPointRange<Double>> = mapOf(
        "radius" to 0.0..24.0, "radiusCard" to 0.0..32.0, "radiusControl" to 0.0..20.0, "hairline" to 0.0..2.0, "borderWidth" to 0.0..3.0,
        "elevationCard" to 0.0..5.0, "elevationFloat" to 0.0..5.0, "elevationPopover" to 0.0..5.0,
        "blurSidebar" to 0.0..40.0, "blurSurface" to 0.0..40.0, "blurOverlay" to 0.0..40.0, "noise" to 0.0..0.1,
        "sheetGap" to 0.0..24.0, "density" to 0.85..1.2, "motionScale" to 0.0..2.0,
    )
    private val UNIT = 0.0..1.0
    private val THEME_ID = Regex("^[a-z0-9][a-z0-9._-]{0,127}$")
    private const val WALL_MAX_BLUR = 40.0

    private fun JSONObject?.strings(): Map<String, String> =
        this?.keys()?.asSequence()?.mapNotNull { k -> optString(k).takeIf { ThemeColor.isHex(it) }?.let { k to it.uppercase() } }?.toMap().orEmpty()

    private fun JSONObject?.nums(): Map<String, Double> =
        this?.keys()?.asSequence()?.mapNotNull { k -> (opt(k) as? Number)?.let { k to it.toDouble() } }?.toMap().orEmpty()

    private fun JSONObject.str(k: String): String? = optString(k).takeIf { has(k) && it.isNotEmpty() }

    private fun wall(o: JSONObject?): ThemeWall? {
        val src = o?.str("src") ?: return null
        fun unit(k: String, def: Double) = (o.opt(k) as? Number)?.toDouble()?.coerceIn(UNIT) ?: def
        return ThemeWall(
            o.str("region") ?: "window", src, o.str("fit") ?: "cover", o.str("position") ?: "center",
            unit("opacity", 1.0), (o.opt("blur") as? Number)?.toDouble()?.coerceIn(0.0, WALL_MAX_BLUR) ?: 0.0,
            o.str("overlay")?.takeIf(ThemeColor::isHex)?.uppercase(), unit("overlayOpacity", 0.0),
        )
    }

    private fun modeDef(mode: String, o: JSONObject?): ThemeModeDef? {
        val seeds = o?.optJSONObject("seeds").strings()
        if (!ThemeColor.SEEDS.all { it in seeds }) return null
        val locked = o?.optJSONArray("locked")?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it in ThemeColor.SEEDS } }
        return ThemeModeDef(seeds, o?.optJSONObject("overrides").strings(), o?.optJSONObject("syntax").strings(), wall(o?.optJSONObject("wallpaper")), locked ?: ThemeColor.lockedSemantic(seeds, mode))
    }

    /** 一套主题; 深色缺 seed 不收 (返回 null)。 */
    fun theme(o: JSONObject?): ThemeDef? {
        o ?: return null
        val dark = modeDef(ThemeColor.DARK, o.optJSONObject(ThemeColor.DARK)) ?: return null
        val fonts = o.optJSONObject("fonts")?.let { f -> listOfNotNull(f.str("ui")?.takeIf { it in FONTS_UI }?.let { "ui" to it }, f.str("code")?.takeIf { it in FONTS_CODE }?.let { "code" to it }).toMap() }.orEmpty()
        val tokens = o.optJSONObject("tokens").nums().filterKeys { it in NUM_TOKENS }.mapValues { (k, v) -> v.coerceIn(NUM_TOKENS.getValue(k)) }
        return ThemeDef(o.optString("id"), o.optString("name"), o.str("author"), o.str("extends"), o.str("material")?.takeIf { it in MATERIALS } ?: DEFAULT_MATERIAL, fonts, tokens, dark, modeDef(ThemeColor.LIGHT, o.optJSONObject(ThemeColor.LIGHT)))
    }

    /** /plugin-contrib/themes 的 items (同协议 ThemeServed: runtimeId + theme) -> 主题目录; 缺运行时 id 或主题的项不收 (同 Web catalogOf)。 */
    fun catalog(items: JSONArray?): Map<String, ThemeDef> {
        items ?: return emptyMap()
        return (0 until items.length()).mapNotNull { i ->
            val it = items.optJSONObject(i) ?: return@mapNotNull null
            val id = it.optString("runtimeId").takeIf { s -> s.isNotEmpty() } ?: return@mapNotNull null
            theme(it.optJSONObject("theme"))?.let { t -> id to t }
        }.toMap()
    }

    /** 深浅各选的主题 id (Web ThemePick), 认不出的丢掉。 */
    fun pick(o: JSONObject?): Map<String, String>? =
        o?.let { p -> ThemeColor.MODES.mapNotNull { m -> p.optString(m).takeIf { THEME_ID.matches(it) }?.let { m to it } }.toMap() }?.takeIf { it.isNotEmpty() }

    fun pickJson(p: Map<String, String>): JSONObject = JSONObject().apply { p.forEach { (k, v) -> put(k, v) } }

    /** 用户层原样 -> 合法的 ThemeTweak; 认不出的键与值进 ignored, 数值钳制 (同协议 parseThemeTweak)。 */
    fun tweak(raw: Any?): Pair<ThemeTweak, List<String>> {
        val ignored = mutableListOf<String>()
        if (raw == null || raw == JSONObject.NULL) return ThemeTweak() to ignored
        val o = raw as? JSONObject ?: return ThemeTweak() to listOf("tweak (不是对象)")
        var t = ThemeTweak()
        fun num(k: String) = (o.opt(k) as? Number)?.toDouble()
        for (k in o.keys()) {
            val v = o.opt(k)
            when {
                k == "colors" && v is JSONObject -> {
                    val colors = mutableMapOf<String, ThemeColors3>()
                    for (m in v.keys()) {
                        val c = v.optJSONObject(m)
                        val bg = c?.opt("bg") as? String; val fg = c?.opt("fg") as? String; val ac = c?.opt("accent") as? String
                        if (m in ThemeColor.MODES && bg != null && fg != null && ac != null) colors[m] = ThemeColors3(bg, fg, ac) else ignored += "tweak.colors.$m"
                    }
                    t = t.copy(colors = colors)
                }
                k == "contrast" && num(k) != null -> t = t.copy(contrast = num(k)!!.coerceIn(UNIT))
                k == "material" && v in MATERIALS -> t = t.copy(material = v as String)
                k == "tokens" && v is JSONObject -> {
                    val tk = mutableMapOf<String, Double>()
                    for (n in v.keys()) {
                        val x = (v.opt(n) as? Number)?.toDouble()
                        if (n in NUM_TOKENS && x != null) tk[n] = x.coerceIn(NUM_TOKENS.getValue(n)) else ignored += "tweak.tokens.$n"
                    }
                    t = t.copy(tokens = tk)
                }
                k == "wallpaper" && v is Boolean -> t = t.copy(wallpaper = v)
                k == "overlayOpacity" && num(k) != null -> t = t.copy(overlayOpacity = num(k)!!.coerceIn(UNIT))
                k == "fonts" && v is JSONObject -> {
                    val f = mutableMapOf<String, String>()
                    (v.opt("ui") as? String).let { if (it in FONTS_UI) f["ui"] = it!! else if (v.has("ui")) ignored += "tweak.fonts.ui" }
                    (v.opt("code") as? String).let { if (it in FONTS_CODE) f["code"] = it!! else if (v.has("code")) ignored += "tweak.fonts.code" }
                    t = t.copy(fonts = f)
                }
                k == "size" && (v as? Number)?.toDouble()?.let { it % 1.0 == 0.0 && it.toInt() in com.hengxin.aioa.kit.AioaThemeSeed.SIZES } == true -> t = t.copy(size = (v as Number).toInt())
                else -> ignored += "tweak.$k"
            }
        }
        return t to ignored
    }

    /** 用户层存回本机 (Web 外观的 tweak 同形)。 */
    fun tweakJson(t: ThemeTweak): JSONObject = JSONObject().apply {
        t.colors?.let { c -> put("colors", JSONObject().apply { c.forEach { (m, x) -> put(m, JSONObject().put("bg", x.bg).put("fg", x.fg).put("accent", x.accent)) } }) }
        t.contrast?.let { put("contrast", it) }
        t.material?.let { put("material", it) }
        t.tokens?.let { tk -> put("tokens", JSONObject().apply { tk.forEach { (k, v) -> put(k, v) } }) }
        t.wallpaper?.let { put("wallpaper", it) }
        t.overlayOpacity?.let { put("overlayOpacity", it) }
        t.fonts?.let { f -> put("fonts", JSONObject().apply { f.forEach { (k, v) -> put(k, v) } }) }
        t.size?.let { put("size", it) }
    }
}
