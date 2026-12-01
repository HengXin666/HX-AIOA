package com.hengxin.aioa.ui.hxoa

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.pressable

// hxoa 管理的手写页 (#142 #144) 已退役, 改由插件服务端给界面挂到插件页面 (#216); 这里只留网盘还在用的全屏页外壳,
// 云 Agent 的 "本机工作区" (CaHxoa.kt) 仍直接调 hxoa 接口 (HxoaApi.kt)

/** 页面栈里的一页: 顶栏 (返回, 标题, 副标题, 右侧按钮) + 内容; 网盘各子页共用。 */
@Composable
internal fun FullPage(onBack: () -> Unit, title: String, sub: String, action: Pair<String, () -> Unit>? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = Aioa.colors
    Column(Modifier.fillMaxSize().background(c.background)) {
        Row(Modifier.fillMaxWidth().background(c.surface).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(CircleShape).pressable(onBack), contentAlignment = Alignment.Center) { Icon("chevron-left", c.text, 24.dp) }
            Column(Modifier.weight(1f)) {
                Text(title, c.text, 16, weight = FontWeight.SemiBold)
                if (sub.isNotEmpty()) Text(sub, c.textSecondary, 12)
            }
            action?.let { (icon, f) -> Box(Modifier.size(44.dp).clip(CircleShape).pressable(f), contentAlignment = Alignment.Center) { Icon(icon, c.textSecondary, 20.dp) } }
        }
        content()
    }
}
