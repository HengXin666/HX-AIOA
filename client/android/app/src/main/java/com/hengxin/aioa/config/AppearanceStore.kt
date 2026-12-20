package com.hengxin.aioa.config

import android.content.Context
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Appearance
import com.hengxin.aioa.kit.ChatLook
import com.hengxin.aioa.kit.DEFAULT_RADIUS
import org.json.JSONObject
import java.io.File

// 默认壁纸: 琉璃内置的抽象渐变 (自绘, #256)
const val WALL_DEFAULT = "liuli"
const val WALL_DIM_DEFAULT = 35


/** 用户的外观设置, 只存相对默认值的覆盖。 */
data class AppearancePrefs(
    val accent: Int? = null,
    val radius: Int = DEFAULT_RADIUS.value.toInt(),
    val compact: Boolean = false,
    // 新外壳 (侧栏 + 顶部标签, 无底栏, #121); 默认开, 只在手机宽度生效; 关掉回到底部五栏 (过渡期保留)
    val newShell: Boolean = true,
    // 壁纸: 内置 id / none / custom; 压暗百分比; 模糊半径 dp
    val wallpaper: String = WALL_DEFAULT,
    val wallDim: Int = WALL_DIM_DEFAULT,
    val wallBlur: Int = 0,
    // 聊天消息行排法 (#797, 与 Web 外观的 chat 同名同值 qq / multica); null = 默认 (QQ, #803)
    val chat: String? = null,
) {
    // 只有深色一套 (#230)
    fun resolve() = Appearance(
        dark = true,
        accent = accent?.let { Color(it) },
        radius = radius.dp,
        compact = compact,
        chat = ChatLook.of(chat),
    )

    fun with(a: Appearance) = copy(
        accent = a.accent?.toArgb(), radius = a.radius.value.toInt(), compact = a.compact,
        chat = a.chat.takeIf { it != ChatLook.DEFAULT }?.key,
    )
}

object AppearanceStore {
    private const val FILE_NAME = "appearance.json"
    private const val KEY_ACCENT = "accent"
    private const val KEY_RADIUS = "radius"
    private const val KEY_COMPACT = "compact"
    private const val KEY_NEW_SHELL = "newShell"
    private const val KEY_WALL = "wallpaper"
    private const val KEY_WALL_DIM = "wallDim"
    private const val KEY_WALL_BLUR = "wallBlur"
    private const val KEY_CHAT = "chat"

    fun load(context: Context): AppearancePrefs {
        val o = JsonFile.read(file(context)) ?: return AppearancePrefs()
        val d = AppearancePrefs()
        return AppearancePrefs(
            accent = if (o.has(KEY_ACCENT)) o.getInt(KEY_ACCENT) else null,
            radius = o.optInt(KEY_RADIUS, d.radius),
            compact = o.optBoolean(KEY_COMPACT, d.compact),
            newShell = o.optBoolean(KEY_NEW_SHELL, d.newShell),
            wallpaper = o.optString(KEY_WALL, d.wallpaper),
            wallDim = o.optInt(KEY_WALL_DIM, d.wallDim),
            wallBlur = o.optInt(KEY_WALL_BLUR, d.wallBlur),
            chat = o.optString(KEY_CHAT).takeIf { k -> ChatLook.entries.any { it.key == k } },
        )
    }

    fun save(context: Context, p: AppearancePrefs) {
        val o = JSONObject().put(KEY_RADIUS, p.radius).put(KEY_COMPACT, p.compact).put(KEY_NEW_SHELL, p.newShell)
            .put(KEY_WALL, p.wallpaper).put(KEY_WALL_DIM, p.wallDim).put(KEY_WALL_BLUR, p.wallBlur)
        p.accent?.let { o.put(KEY_ACCENT, it) }
        p.chat?.let { o.put(KEY_CHAT, it) }
        JsonFile.write(file(context), o)
    }

    private fun file(context: Context) = File(context.filesDir, FILE_NAME)
}
