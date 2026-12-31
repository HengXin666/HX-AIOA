package com.hengxin.aioa.ui

import androidx.compose.runtime.Composable
import com.hengxin.aioa.proto.DISPATCH_PAUSED_NOTE
import com.hengxin.aioa.proto.DISPATCH_PAUSED_TITLE
import com.hengxin.aioa.proto.DISPATCH_PAUSE_GROUP
import com.hengxin.aioa.proto.DISPATCH_PAUSE_HINT
import com.hengxin.aioa.proto.DISPATCH_PAUSE_LABEL
import com.hengxin.aioa.proto.DISPATCH_RESUME_LABEL
import com.hengxin.aioa.proto.POINT_DISPATCH_PAUSED
import com.hengxin.aioa.proto.POINT_DISPATCH_PAUSE_ROW
import com.hengxin.hxui.FlatSwitch
import com.hengxin.hxui.GlassGlyph
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitBlock
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.Point

// 全局急停的开关行与总览提示条 (#2491, 同 Web ui/overview/DispatchPause.tsx): 只依赖 kit 与 proto, :ui 的截图测试画的是同一份; 文案取 proto 同一组常量, 与 Web 逐字一致
private const val ICON_PAUSE = "circle-pause"

/** 外接令牌页最上面一组: 暂停所有派活 (调用方只给主人画); 切点 ui.settings.dispatch-pause。 */
@Composable
fun DispatchPauseBlockView(paused: Boolean, onChange: (Boolean) -> Unit) = Point(POINT_DISPATCH_PAUSE_ROW) {
    KitBlock(DISPATCH_PAUSE_GROUP, icon = ICON_PAUSE) {
        KitRow(
            DISPATCH_PAUSE_LABEL, DISPATCH_PAUSE_HINT, subLines = 3,
            lead = { GlassGlyph(ICON_PAUSE) }, end = { FlatSwitch(paused, onChange = onChange) }, onClick = { onChange(!paused) },
        )
    }
}

/** 总览顶部的暂停提示条, 右侧恢复 (调用方只在暂停着且是主人时画); 切点 ui.overview.dispatch-paused。 */
@Composable
fun DispatchPausedNoticeView(onResume: () -> Unit) = Point(POINT_DISPATCH_PAUSED) {
    KitNotice(DISPATCH_PAUSED_NOTE, KitTone.Warning, title = DISPATCH_PAUSED_TITLE, icon = ICON_PAUSE, action = {
        HxButton(DISPATCH_RESUME_LABEL, onResume, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
    })
}
