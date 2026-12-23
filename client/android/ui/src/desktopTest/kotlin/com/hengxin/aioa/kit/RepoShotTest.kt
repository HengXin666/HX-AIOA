package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.MappingLevel
import com.hengxin.aioa.proto.Repo
import com.hengxin.aioa.proto.RepoRef
import com.hengxin.aioa.proto.RepoSource
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test
import kotlin.test.assertEquals

// 群继承映射的 hxoa 工作区的 Git 仓库 (#845): 群顶栏副行的仓库胶囊 (ui.chat.header.repo), 群资料头与 Git 项目行 (没填灰显继承值 + 来源), 项目设置的 Git 仓库行;
// 群资料与项目页照 App 的 GroupSettingsPage / ProjectSettings 用 kit 件复刻; 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/repo"
private const val SETTLE_MS = 1200L
private const val WALL_DIM = 0.35f

private val INHERIT = RepoRef("https://github.com/HengXin666/HX-AIOA", RepoSource.HXOA, "HX-AIOA", MappingLevel.PROJECT)
private const val OWN = "https://github.com/lolioa/HX-UI"
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val MING = Who("ming", "小明", WhoKind.Person, Color.Unspecified)

@Composable
private fun Room(repo: RepoRef?, opened: (String) -> Unit = {}) {
    val room = remember {
        ChatRoomState(ME) { "12:42" }.apply {
            append(ChatMsg("m1", MING, "登录页白屏的 PR 我提了, 帮忙看下", "12:40", divider = "今天 12:40"), animate = false)
            append(ChatMsg("m2", ME, "好, 我在仓库里看", "12:41"), animate = false)
            subtitle = "5 人 · 小明的助手 在读"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { s: Dp -> Box(Modifier.size(s).clip(CircleShape).background(Aioa.colors.surfaceAlt)) }
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 5, subLead = repo?.let { r -> @Composable { Point(Repo.POINT_HEADER) { KitRepoChip(Repo.label(r.url), { opened(r.url) }) } } })
}

/** 群资料 (GroupSettingsPage): 头部标签后跟仓库胶囊; 资料组 Git 项目行 (GiEdit 的 ghost / sub)。 */
@Composable
private fun Info(own: String?) {
    val eff = Repo.chat(own, INHERIT)!!
    PageFrame("群信息", {}) {
        KitEntityHead("AIOA 开发群", sub = "g_8f2a1c", size = KitEntitySize.Page, tags = {
            SoftTag("产品组 › 前端", Aioa.colors.accent)
            Point(Repo.POINT_HEADER) { KitRepoChip(Repo.label(eff.url), {}) }
        }) { Box(Modifier.size(KitEntitySize.Page.face).clip(CircleShape).background(Aioa.colors.surfaceAlt)) }
        KitBlock("资料", flush = true) {
            KitRow("群名称", status = "AIOA 开发群", end = { MetaChevron() }, onClick = {})
            KitRow("议题", status = "进行中 2", end = { MetaChevron() }, onClick = {})
            Point("ui.group.repo") {
                KitRow("Git 项目", Repo.hint(own, INHERIT), status = Repo.label(own ?: INHERIT.url), statusColor = if (own == null) Aioa.colors.textTertiary else null, subLines = 3, end = { MetaChevron() }, onClick = {})
            }
            KitRow("所属项目", status = "产品组")
        }
    }
}

/** 项目设置 (ProjectSettings): 基本组里只读的 Git 仓库行, 次行写来源。 */
@Composable
private fun Project() = PageFrame("项目设置", {}) {
    KitBlock("基本", flush = true) {
        KitRow("名称", status = "产品组", end = { MetaChevron() }, onClick = {})
        KitRow("图标", status = "默认", end = { MetaChevron() }, onClick = {})
        Point(Repo.POINT_PROJECT) {
            KitRow(Repo.TITLE, Repo.sourceLine(INHERIT), status = Repo.label(INHERIT.url), subLines = 2, lead = { GlassGlyph(REPO_ICON) }, end = { Icon("external-link", Aioa.colors.textSecondary, 14.dp) }, onClick = {})
        }
        KitRow("可见性", status = "项目成员")
    }
}

@OptIn(ExperimentalTestApi::class)
class RepoShotTest {
    private fun shot(name: String, dark: Boolean = true, test: DesktopComposeUiTest.() -> Unit = {}, content: @Composable () -> Unit) =
        runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
            val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
            setContent {
                CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                    if (dark) {
                        AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) {
                            WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } }
                        }
                    } else {
                        AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { content() } }
                    }
                }
            }
            mainClock.advanceTimeBy(SETTLE_MS)
            test()
            onRoot().captureRoboImage("$OUT/$name.png")
        }

    @Test fun 顶栏_继承_暗色() {
        var opened = ""
        shot("01-header-inherit-dark", test = {
            onNodeWithText("5 人 · 小明的助手 在读").assertExists()
            onNodeWithText("HengXin666/HX-AIOA").performClick()
            assertEquals(INHERIT.url, opened, "点胶囊打开仓库")
        }) { Room(INHERIT) { opened = it } }
    }

    @Test fun 顶栏_本群填的_亮色() = shot("02-header-own-light", dark = false, test = { onNodeWithText("lolioa/HX-UI").assertExists() }) { Room(Repo.chat(OWN, INHERIT)) }

    @Test fun 顶栏_没有仓库_暗色() = shot("03-header-none-dark", test = { onNodeWithText("HengXin666/HX-AIOA").assertDoesNotExist() }) { Room(null) }

    @Test fun 群资料_继承_暗色() = shot("04-info-inherit-dark", test = {
        onNodeWithText("来自 hxoa 工作区 HX-AIOA (项目), 填了就用这里的, 清空回到继承的仓库").assertExists()
    }) { Info(null) }

    @Test fun 群资料_本群填的_亮色() = shot("05-info-own-light", dark = false, test = {
        onNodeWithText("已覆盖继承的 HengXin666/HX-AIOA (来自 hxoa 工作区 HX-AIOA (项目)), 清空回到它").assertExists()
    }) { Info(OWN) }

    @Test fun 项目设置_暗色() = shot("06-project-dark", test = { onNodeWithText("来自 hxoa 工作区 HX-AIOA (项目)").assertExists() }) { Project() }

    @Test fun 项目设置_亮色() = shot("07-project-light", dark = false) { Project() }
}
