package com.hengxin.aioa.kit

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.NEED_ME_KIND_ASK
import com.hengxin.aioa.proto.NEED_ME_KIND_EVENT
import com.hengxin.aioa.proto.NEED_ME_KIND_GATE
import com.hengxin.aioa.proto.NeedMeItem
import com.hengxin.aioa.proto.NeedMeView
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// "需要我" 服务端列的几件 (#2587): 议题关卡待评审 (看议题, 不能忽略), 本地 Agent 要人 (带群 看会话, 没群无按钮), 成员事件 (看会话 / 忽略); 按钮与标题取 NeedMeView.remote, 同 app 的 NeedDecision
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val IGNORE = "忽略"

class NeedMeRemoteShotTest {
    private val items = listOf(
        NeedMeItem("g:42", NEED_ME_KIND_GATE, "发布 v2 上线窗口", 1L, "g1", 42),
        NeedMeItem("a:l:k1", NEED_ME_KIND_ASK, "反重力 要人: 要不要删旧表", 1L, "g2"),
        NeedMeItem("a:l:k2", NEED_ME_KIND_ASK, "小热 要人: 等你回话", 1L),
        NeedMeItem("e:e7", NEED_ME_KIND_EVENT, "林木: 给评审意见", 1L, "g3"),
    )

    @Test fun 关卡与要人() {
        val out = File(OUT).apply { mkdirs() }
        for (warm in listOf(false, true)) {
            val scene = appLiuliScene(warm) {
                CompositionLocalProvider(LocalLiuli provides true) {
                    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 48.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        for (it in items) {
                            val v = NeedMeView.remote(it)
                            HxDecisionCard("刚刚", v.title, actions = listOfNotNull(v.look?.let { l -> HxAction(l) {} }, HxAction(IGNORE) {}.takeIf { v.ignore }))
                        }
                    }
                }
            }
            var t = 0L
            while (t <= SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val png = scene.render(t * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes
            File(out, "need-me-remote-${if (warm) "warm" else "cool"}.png").writeBytes(png)
            scene.close()
        }
    }
}
