package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import com.hengxin.hxui.KitChips
import com.hengxin.hxui.kitToast
import kotlinx.coroutines.launch

// 议题卡的状态字段 (#2423); 证据链的画法在 TopicStill.kt 的 TopicEvidence (#2534)

/** 状态五选一 (在做 / 等主人 / 等外部 / 待验收 / 已结); 进已结被服务端拒时把原因弹出来。 */
@Composable
fun TopicStateChips(t: Topic, enabled: Boolean, onSave: suspend (TopicField, String) -> Unit) {
    val scope = rememberCoroutineScope()
    KitChips(
        TopicStage.entries, { it == t.track.state }, { it.text },
        { s -> if (enabled && s != t.track.state) scope.launch { runCatching { onSave(TopicField.State, s.wire) }.onFailure { kitToast("${it.message}", error = true) } } },
        wrap = true,
    )
}
