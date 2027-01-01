package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import com.hengxin.hxui.*
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 动画走完再截
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val GROUP_INFO_H = 1720
// 云 Agent 看板列表是三级分组树 (#906), 比一屏高
private const val CLOUD_BOARD_H = 1180
// 待办新建表单 (#1310) 有十几个字段, 比一屏高
private const val TODO_EDIT_H = 1400
// 评审件详情 (#2025): 原话, 图, 选项, 流转记录一屏放不下
private const val REVIEW_H = 1600
// 特化模型 (#1780): 下拉, 预览与改了的步一屏放不下
private const val SPEC_H = 1500
private const val SPEC_B_H = 2000

/**
 * 非资源类内部页截图 (#230 布局 v2): Agent, 云 Agent, 待办, 邮件, 群设置, CF 额度与调试图表, 搜索, 系统事件。
 * 同 AppShotsTest, 用 kit 件按页面代码的排法复刻 (AppPagesInner*.kt), 页面结构改了要同步; 文件名前缀 2x 与主要页面的 0x 分开。
 */
class AppShotsInnerTest {
    private fun shot(name: String, h: Int = H, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (h * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark, radius = AIOA_RADIUS)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val image = scene.render(SETTLE_MS * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun agent页() = shot("21-agent-tasks") { AgentTasksShot() }
    @Test fun 云agent列表() = shot("22-cloud-board", CLOUD_BOARD_H) { CloudBoardShot() }
    @Test fun 云agent额度() = shot("23-cloud-quota") { CloudQuotaShot() }
    // 待办看板 (#1309): 待办插件出的插件界面, 画服务端单测出的样例 (protocol/fixtures/plugin-view/todo-board.json); 分区, 派活方, 按状态 (kanban)
    @Test fun 待办看板() = shot("24-todo-board") { TodoBoardShot("area") }
    @Test fun 待办看板_派活方() = shot("24-todo-board-lead") { TodoBoardShot("lead") }
    @Test fun 待办看板_按状态() = shot("24-todo-board-state") { TodoBoardShot("state") }
    // 待办详情与新建 (#1310): 待办插件出的插件界面, 画 protocol/fixtures/plugin-view/todo-item.json
    @Test fun 待办详情() = shot("24-todo-detail") { TodoItemShot("detail") }
    @Test fun 待办新建() = shot("24-todo-edit", TODO_EDIT_H) { TodoItemShot("fresh") }
    // 评审件 (#2025): 画 protocol/fixtures/plugin-view/todo-review.json, Web ?mock=todo-review 同一份, 412x915 同视口对照
    @Test fun 评审件_待我评审() = shot("24-todo-review-queue") { TodoReviewShot("queue") }
    @Test fun 评审件_横幅() = shot("24-todo-review-banner") { TodoReviewShot("banner") }
    @Test fun 评审件_待评审详情() = shot("24-todo-review-pending", REVIEW_H) { TodoReviewShot("pending") }
    @Test fun 评审件_已驳回详情() = shot("24-todo-review-rejected", REVIEW_H) { TodoReviewShot("rejected") }
    @Test fun 评审件_重点卡() = shot("24-todo-review-focus") { TodoReviewShot("focus") }
    @Test fun 邮件列表() = shot("25-mail-list") { MailListShot() }
    @Test fun 邮件详情() = shot("26-mail-detail") { MailDetailShot() }
    // 群信息整页 (#506): 群主与普通成员各一张, 拉长到看得见页底
    @Test fun 群信息_群主() = shot("27-group-settings", GROUP_INFO_H) { GroupSettingsShot() }
    @Test fun 群信息_范围Agent读本群关() = shot("27-group-settings-scope-read-off", GROUP_INFO_H) { GroupSettingsShot(scopeRead = false) }
    @Test fun 群信息_成员() = shot("27-group-settings-member", GROUP_INFO_H) { GroupSettingsShot(owner = false) }
    @Test fun 群信息_成员_定时巡群不在听() = shot("27-group-settings-member-idle", GROUP_INFO_H) { GroupSettingsShot(owner = false, listening = false) }
    // 自助接入的 Agent 按分组折叠 (#877): 一组展开, 一组收起, 没分组的 (含定时巡群) 收进最后一组 "未分组 (2)"
    @Test fun 群信息_Agent分组() = shot("27-group-settings-grouped", GROUP_INFO_H) { GroupSettingsShot(grouped = true) }
    @Test fun 群信息_Agent分组全展开() = shot("27-group-settings-grouped-open", GROUP_INFO_H) { GroupSettingsShot(grouped = true, fold = false) }
    @Test fun 群成员() = shot("28-group-members") { GroupMembersShot() }
    // 设置子页在 App 里套着 LiuliPage (SettingsPageFrame), 只出深色琉璃一张 (#316)
    private fun liuliShot(name: String, page: @Composable () -> Unit) {
        val scene = appLiuliScene(page = page)
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(File(OUT).apply { mkdirs() }, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    @Test fun cf额度() = liuliShot("29-cf-usage") { CfUsageShot() }
    @Test fun 调试图表() = liuliShot("30-debug-charts") { DebugChartsShot() }
    @Test fun 搜索() = shot("31-search") { HomeSearchShot() }
    @Test fun 系统事件() = shot("32-event-sheet") { EventSheetShot() }
    @Test fun 提示词列表() = liuliShot("35-prompts") { PromptsListShot() }
    @Test fun 提示词详情() = liuliShot("36-prompt-detail") { PromptDetailShot() }
    // 特化模型 (#1780): 下拉看模型 + 按接法预览; 默认 / Hark 特化 (生效中) / 我的 B 模型重写一步, 拉长看全
    @Test fun 特化模型_默认() = shot("37-prompt-models-default", SPEC_H) { PromptModelsShot("default") }
    @Test fun 特化模型_hark() = shot("37-prompt-models-hark", SPEC_H) { PromptModelsShot("hark") }
    @Test fun 特化模型_b模型() = shot("37-prompt-models-b", SPEC_B_H) { PromptModelsShot("b") }
}
