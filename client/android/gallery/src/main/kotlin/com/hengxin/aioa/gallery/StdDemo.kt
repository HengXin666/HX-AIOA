package com.hengxin.aioa.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.AioaShape
import com.hengxin.aioa.kit.AioaSize
import com.hengxin.aioa.kit.CheckBox
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.ConfirmDialogPreview
import com.hengxin.aioa.kit.ConfirmTone
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.Glyph
import com.hengxin.aioa.kit.HomeRow
import com.hengxin.aioa.kit.HomeSection
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.ListGroup
import com.hengxin.aioa.kit.ProgressLine
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.SoftTag
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text

/** 画廊 "规范版": 组件库里的规范件 (docs/design/ui-spec/android-components.md), 与 "现用组件" 同顺序。 */
@Composable
fun StdDemo() {
    val c = Aioa.colors
    var seg by remember { mutableStateOf("all") }
    var sw by remember { mutableStateOf(true) }
    var ck by remember { mutableStateOf(true) }
    var name by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Shelf2("按钮 HxButton: 变体与尺寸") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HxButton("保存", {}); HxButton("取消", {}, variant = HxButtonVariant.Secondary)
                HxButton("更多", {}, variant = HxButtonVariant.Ghost); HxButton("删除", {}, variant = HxButtonVariant.Destructive)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                HxButton("小", {}, size = HxButtonSize.Sm); HxButton("大", {}, size = HxButtonSize.Lg)
                HxButton("保存中", {}, loading = true); HxButton("不可用", {}, enabled = false)
                HxButton(icon = "plus", onClick = {}, variant = HxButtonVariant.Secondary, size = HxButtonSize.Icon)
            }
            HxButton("新建群聊", {}, Modifier.fillMaxWidth(), icon = "message-square-plus", size = HxButtonSize.Lg)
        }
        Shelf2("选择片 Chip (可点) 与状态标签 SoftTag (不可点)") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("all" to "全部 5", "drop" to "降价 2", "set" to "设置").forEach { (k, t) -> Chip(t, seg == k) { seg = k } } }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { SoftTag("到价", c.success); SoftTag("限流", c.warning); SoftTag("失败", c.danger); SoftTag("已停用", c.textSecondary) }
        }
        Shelf2("开关 FlatSwitch 与勾选 CheckBox") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                FlatSwitch(sw) { sw = it }; FlatSwitch(!sw) { sw = !it }; FlatSwitch(true, enabled = false)
                CheckBox(ck); CheckBox(!ck)
            }
        }
        Shelf2("输入框 Field") {
            Field(name, { name = it }, label = "群名", placeholder = "给群起个名字", hint = "最多 20 个字")
            Field("1380013", {}, label = "手机号", error = "手机号是 11 位")
            Field("", {}, placeholder = "搜索消息", lead = { Icon("search", c.textSecondary, 18.dp) })
        }
        HomeSection("分组列表 ListGroup + HomeRow") {
            HomeRow("消息通知", lead = { Glyph("bell") }, end = { FlatSwitch(sw) { sw = it } })
            HomeRow("免打扰时段", trail = "23:00 - 08:00", divider = true, lead = { Glyph("moon") }, end = { Icon("chevron-right", c.textSecondary, 16.dp) }) {}
            HomeRow("推送通道", "小米推送, Web Push", divider = true, lead = { Glyph("send") }, end = { Icon("chevron-right", c.textSecondary, 16.dp) })
        }
        Shelf2("进度与加载: ProgressLine, Spinner, KitLoading") {
            ProgressLine(0.4f)
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) { Spinner(); KitLoading(rows = 1) }
        }
        Shelf2("浮层: 对话框 ConfirmDialog, 底部弹层样子") {
            ConfirmDialogPreview("删除这条监控?", "删除后不能恢复, 历史价格也会一起清掉。", "删除", ConfirmTone.Destructive)
            SheetLook()
        }
    }
}

/** 底部弹层的样子 (抓手, 顶 24 圆角, 浮层底); 弹层组件做好后换成真件。 */
@Composable
private fun SheetLook() {
    val c = Aioa.colors
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(topStart = AioaShape.overlay, topEnd = AioaShape.overlay)).background(c.popover).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.align(Alignment.CenterHorizontally).size(AioaSize.grabberW, AioaSize.grabberH).clip(CircleShape).background(c.border))
        Text("群设置", c.text, 17, weight = FontWeight.SemiBold)
        ListGroup {
            HomeRow("置顶", end = { FlatSwitch(true) })
            HomeRow("清空聊天记录", divider = true, end = { Icon("chevron-right", c.textSecondary, 16.dp) })
        }
        HxButton("退出群聊", {}, Modifier.fillMaxWidth(), variant = HxButtonVariant.Destructive, size = HxButtonSize.Lg)
    }
}

@Composable
private fun Shelf2(title: String, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, Aioa.colors.textSecondary, 13, weight = FontWeight.SemiBold)
        content()
    }
}
