package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvErrorLine
import com.hengxin.aioa.ui.pview.PvJson
import com.hengxin.aioa.ui.pview.PvPageSkeleton
import com.hengxin.aioa.ui.pview.TXT_STALE
import com.hengxin.aioa.ui.pview.TXT_UNDONE
import com.hengxin.aioa.ui.pview.optimisticStart
import com.hengxin.aioa.ui.pview.optimisticUndo
import com.hengxin.aioa.ui.pview.pvUndoneToast
import io.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import org.json.JSONObject

// 插件页秒开三态 (#2351 u4, 议题#35215) 的桌面渲染截图: 骨架 / 断网显示上一份 / 乐观动作没写上退回 + 底部 toast 重试。
// 画法用 App 同一份 (pages 的 PvStateViews.kt), 外框是 app.page 的 KitPage; 这是桌面 Compose 渲染, 不是真机。
// 与 Web ?mock=pvpage 同一份样例 (protocol/fixtures/plugin-view/media.json), 412 宽同视口对照
private const val W = 412
private const val H = 915
private const val OUT = "build/outputs/roborazzi/pvstates"
private const val NEXT = "看完第 13 话"
// 同 net/ApiError.describe(ConnectException) 的写法
private const val NET_ERR = "网络不通: 连不上服务端, 检查网络或代理"
private const val SERVER_ERR = "服务暂不可用"
private val FIXTURE = JSONObject(File("../../../protocol/fixtures/plugin-view/media.json").readText())

@OptIn(ExperimentalTestApi::class)
class PvStatesShotTest {
    private val view = PvJson.view(FIXTURE.getJSONObject("view"))

    @Composable
    private fun Frame(dark: Boolean, body: @Composable () -> Unit) {
        AioaTheme(Appearance(dark = dark)) {
            // 骨架晚 200ms 才出现且一直呼吸, 截图时按 "减少动画" 直接画出
            androidx.compose.runtime.CompositionLocalProvider(LocalReduceMotion provides true) { Adaptive(Modifier) {
                Box(Modifier.fillMaxSize().background(Aioa.colors.page)) {
                    KitPage("追番", Modifier.fillMaxSize(), subtitle = "插件页 · app.page", onBack = {}) {
                        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) { body() }
                    }
                    KitToastHost()
                }
            } }
        }
    }

    private fun shot(name: String, dark: Boolean, step: androidx.compose.ui.test.ComposeUiTest.() -> Unit = {}, body: @Composable () -> Unit) = runDesktopComposeUiTest(W, H) {
        KitToastState.current = null
        setContent { Frame(dark, body) }
        waitForIdle()
        step()
        waitForIdle()
        Thread.sleep(800)
        waitForIdle()
        File(OUT).mkdirs()
        onAllNodes(isRoot()).onFirst().captureRoboImage("$OUT/$name.png")
    }

    // 1 骨架: 第一次打开, 本机没有上一份, 网络没回
    @Test
    fun skeleton() = shot("pv-1-skeleton-dark", dark = true) { PvPageSkeleton() }

    // 2 过期: 有上一份, 这次没连上 (pvOpen 给的 "$TXT_STALE (原因)"), 次要色一行在界面上方
    @Test
    fun stale() = shot("pv-2-stale-dark", dark = true) {
        PvErrorLine("$TXT_STALE ($NET_ERR)")
        PluginViewBody(view, Host)
    }

    // 3 撤销: 点 看完第 13 话 先套 optimistic 补丁变 14, 动作失败退回 13 (optimisticStart / optimisticUndo 真函数), 底部 toast 带重试
    @Test
    fun undo() {
        val calls = mutableListOf<String>()
        shot("pv-3-undo-dark", dark = true, step = {
            onAllNodesWithText(NEXT).onFirst().performClick()
            waitForIdle()
            assertEquals("$TXT_UNDONE: $SERVER_ERR", KitToastState.current?.text)
            assertEquals("重试", KitToastState.current?.action)
        }) {
            var cur by remember { mutableStateOf(view) }
            val host = object : PvHost by Host {
                override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) {
                    calls += action.call
                    val o = optimisticStart(cur, action) ?: return done(false)
                    cur = o.shown
                    // 回包失败: 期间没被换过就退回点之前那份
                    cur = optimisticUndo(cur, o) ?: cur
                    pvUndoneToast(SERVER_ERR) {}
                    done(false)
                }
            }
            PluginViewBody(cur, host)
        }
        assertEquals(listOf("watched"), calls)
    }

    @Test
    fun undoLight() = shot("pv-3-undo-light", dark = false, step = {
        pvUndoneToast(SERVER_ERR) {}
        waitForIdle()
    }) { PluginViewBody(view, Host) }

    private object Host : PvHost {
        override fun now() = 0L
        override fun local(ts: Long, fmt: String) = ""
        override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
        override fun open(url: String) {}
    }
}
