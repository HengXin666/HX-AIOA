package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ConvergeMigrate
import com.hengxin.aioa.ui.settings.ConvergeMigrateSections
import com.hengxin.aioa.ui.settings.MigrateActions
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import org.json.JSONObject
import java.io.File
import kotlin.test.Test

// 我 → 维护 → 域迁成项目 (#2541): 渲染 App 真页面的画法 ConvergeMigrateSections; 数据同 Web harness (client/web/src/ui/me/converge-mock.ts, 假项目里 6 个域), 412 dp 宽 2 倍
private const val W = 412
private const val H = 1500
private const val SCALE = 2f
private const val SETTLE_MS = 1200L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/converge"
private const val NOW = 1_764_914_400_000L
private const val HOUR = 3_600_000L
private val PROJ_NAMES = mapOf("j:product" to "产品组", "j:dev" to "开发组", "j:qa" to "测试组")
private const val COUNTS = """{"domains":6,"projects":6,"chats":8,"notifies":1,"stars":1}"""
private val BY_DOMAIN = listOf(
    Triple("d_req", "需求", "j:product") to 2, Triple("d_design", "设计", "j:product") to 1, Triple("d_fe", "前端", "j:dev") to 2,
    Triple("d_be", "后端", "j:dev") to 2, Triple("d_rel", "发布", "j:dev") to 1, Triple("d_reg", "回归", "j:qa") to 1,
).joinToString(",") { (d, n) -> """{"domain":"${d.first}","name":"${d.second}","project":"${d.third}","workspace":"w:hxoa","chats":$n,"notifies":${if (d.first == "d_rel") 1 else 0},"stars":${if (d.first == "d_fe") 1 else 0}}""" }
private const val STEPS = 24

private fun view(runs: String, empty: Boolean = false) = ConvergeMigrate.parse(
    JSONObject(
        """{"plan":{"steps":[${if (empty) "" else (1..STEPS).joinToString(",") { "{}" }}],"counts":${if (empty) """{"domains":0,"projects":0,"chats":0,"notifies":0,"stars":0}""" else COUNTS},
            "byDomain":[${if (empty) "" else BY_DOMAIN}],"skipped":[]},
            "line":"${if (empty) "域 0 个 → 新项目 0 个, 搬群 0 个, 提醒目标 0 个, 星标 0 个; 写库 0 步, 回滚 0 步, 跳过 0 个域" else "域 6 个 → 新项目 6 个, 搬群 8 个, 提醒目标 1 个, 星标 1 个; 写库 $STEPS 步, 回滚 $STEPS 步, 跳过 0 个域"}",
            "runs":[$runs]}""",
    ),
)!!

private fun run(state: String, applied: Int, rolledBack: Int, undo: Int, error: String? = null, undone: Boolean = false) =
    """{"id":"mr_$state","at":${NOW - HOUR},"by":"u_hx","state":"$state","counts":$COUNTS,"total":$STEPS,"applied":$applied,"rolledBack":$rolledBack,"undoSteps":$undo${error?.let { ",\"error\":\"$it\"" } ?: ""}${if (undone) ",\"undoneAt\":$NOW" else ""}}"""

private val NO_ACT = object : MigrateActions {
    override suspend fun apply(steps: Int) {}
    override suspend fun rollback() {}
    override fun retry() {}
}

class ConvergeMigrateShotTest {
    private fun shot(name: String, dark: Boolean = true, page: @Composable () -> Unit) {
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { Column(Modifier.verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) { page() } } }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(OUT).mkdirs()
        File(OUT, "$name-${if (dark) "dark" else "light"}.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun 计划() = shot("01-plan") { ConvergeMigrateSections(view(""), "", PROJ_NAMES, false, NO_ACT, NOW) }
    @Test fun 计划浅色() = shot("01-plan", dark = false) { ConvergeMigrateSections(view(""), "", PROJ_NAMES, false, NO_ACT, NOW) }
    @Test fun 执行中() = shot("02-running") { ConvergeMigrateSections(view(run("applying", 0, 0, STEPS)), "", PROJ_NAMES, true, NO_ACT, NOW) }
    @Test fun 已迁可回滚() = shot("03-applied") { ConvergeMigrateSections(view(run("applied", STEPS, 0, STEPS), empty = true), "", PROJ_NAMES, false, NO_ACT, NOW) }
    @Test fun 失败已回滚() = shot("04-failed") { ConvergeMigrateSections(view(run("failed", 7, 7, 0, "KV 写挂了")), "", PROJ_NAMES, false, NO_ACT, NOW) }
    @Test fun 已回滚() = shot("05-rolled") { ConvergeMigrateSections(view(run("rolled_back", STEPS, STEPS, 0, undone = true)), "", PROJ_NAMES, false, NO_ACT, NOW) }
    @Test fun 取不到() = shot("06-error") { ConvergeMigrateSections(null, "服务端还没有这个接口, 先升级服务端", PROJ_NAMES, false, NO_ACT, NOW) }
}
