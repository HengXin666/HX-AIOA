package com.hengxin.aioa.ui.hxoa

import androidx.compose.foundation.layout.Box
import com.hengxin.aioa.kit.WallpaperFill
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.hengxin.aioa.kit.PageAction
import com.hengxin.aioa.kit.PageBar

// hxoa 管理的手写页 (#142 #144) 已退役, 改由插件服务端给界面挂到插件页面 (#216); 这里只留网盘还在用的全屏页外壳,
// 云 Agent 的 "工作区" 授权浮层 (CaHxoa.kt, #749) 读写 hxoa/agent-ws 接口

/** 页面栈里的一页: 统一顶栏 (返回方块, 标题与副标题左对齐, 右上圆钮) + 内容 (内容自己排边距与滚动); 网盘各子页共用。 */
@Composable
internal fun FullPage(onBack: () -> Unit, title: String, sub: String, action: Pair<String, () -> Unit>? = null, content: @Composable ColumnScope.() -> Unit) {
    // 叠在网盘列表上面: 底铺同一张壁纸 (没壁纸是底色), 挡住下层
    Box(Modifier.fillMaxSize()) {
        WallpaperFill(Modifier.matchParentSize())
        Column(Modifier.fillMaxSize()) {
            PageBar(title, onBack, sub = sub, action = action?.let { (icon, run) -> PageAction(icon, icon, onClick = run) })
            content()
        }
    }
}
