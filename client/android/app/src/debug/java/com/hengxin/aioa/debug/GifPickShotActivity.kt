package com.hengxin.aioa.debug

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.config.AppearanceStore
import com.hengxin.aioa.config.systemDark
import com.hengxin.aioa.kit.AioaTheme
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.KitAvatarEdit
import com.hengxin.aioa.kit.PlaceKind
import com.hengxin.aioa.ui.AioaMaterial
import com.hengxin.aioa.ui.ImagePickerRoot
import com.hengxin.aioa.ui.chat.AvatarMotion
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.page

/**
 * 动图头像选图实测 (#2194, 只在 debug 包): 根上挂真的 ImagePickerRoot (系统照片选择器 + App 的 GIF 逐帧裁), 下面一个真的 KitAvatarEdit;
 * 用群头像这一种 (人像只许按 uid 取, #469); 换好的头像不上传, 记进 AvatarMotion 就地播, 旁边列表尺寸画首帧加 GIF 标。tools/gif-pick-shot.sh 在模拟器上点它, 选 GIF, 截裁剪页与结果。
 * 主题跟 intent 的 dark 参数 (true / false), 不给按本机外观。
 */
class GifPickShotActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val saved = AppearanceStore.load(this).resolve(systemDark())
        val appearance = if (intent.hasExtra(EXTRA_DARK)) saved.copy(dark = intent.getBooleanExtra(EXTRA_DARK, saved.dark)) else saved
        setContent {
            AioaTheme(appearance) {
                AioaMaterial(appearance.dark) {
                    ImagePickerRoot {
                        val c = Aioa.colors
                        var face by remember { mutableStateOf<Face>(Face.Place(PlaceKind.GROUP, null)) }
                        var note by remember { mutableStateOf("点上面的圆选一张 GIF") }
                        Column(Modifier.fillMaxSize().background(c.page).statusBarsPadding().padding(24.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                            Text("动图选图实测 #2194", color = c.text)
                            KitAvatarEdit(face, 96.dp, "群头像", onSave = { img ->
                                AvatarMotion.note(img.preview, img.bytes)
                                face = Face.Place(PlaceKind.GROUP, img.preview)
                                note = "${img.mime} · ${img.width}x${img.height} · ${img.bytes.size / 1024}KB"
                            })
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                KitAvatar("me", 40.dp, face)
                                Text("列表里: 首帧加 GIF 标", color = c.textSecondary)
                            }
                            Text(note, color = c.textSecondary)
                        }
                    }
                }
            }
        }
    }

    private companion object {
        const val EXTRA_DARK = "dark"
    }
}
