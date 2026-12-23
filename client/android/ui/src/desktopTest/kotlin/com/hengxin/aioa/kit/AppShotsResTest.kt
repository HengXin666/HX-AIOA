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

// 与 AppShotsTest 同一套出图参数: 手机 412x915 dp, 2 倍, 动画走完再截, 出到同一目录 (CI 产物 app-shots)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"

/**
 * 资源类内部页截图 (#230 内部页换新 kit): GitHub, GitHub 额度 (#766), 主机子页, Docker, Cloudflare, 网盘, 服务器看板, 插件, 空间看板。
 * 与 AppShotsTest 分开放, 免得与其它子任务改同一个文件; 复刻在 AppPagesGithub.kt 等, 页面结构改了同步那里。
 */
class AppShotsResTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        for (dark in listOf(false, true)) {
            val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
                CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                    AioaTheme(Appearance(dark = dark)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { page() } }
                }
            }
            var t = 0L
            while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
            val image = scene.render(SETTLE_MS * 1_000_000)
            File(out, "$name-${if (dark) "dark" else "light"}.png").writeBytes(image.encodeToData(EncodedImageFormat.PNG)!!.bytes)
            scene.close()
        }
    }

    @Test fun GitHub_列表上半() = shot("res-01-github-top") { GithubListTopPage() }
    @Test fun GitHub_列表下半() = shot("res-02-github-bottom") { GithubListBottomPage() }
    @Test fun GitHub_仓库详情() = shot("res-03-github-repo") { GithubRepoPageShot() }
    @Test fun Docker_容器列表() = shot("res-04-docker") { DockerListShot() }
    @Test fun CF_额度与流量() = shot("res-05-cloudflare") { CfPageShot() }
    @Test fun 看板与网盘() = shot("res-06-board-drive") { BoardDriveShot() }
    @Test fun 探针有新版() = shot("res-07-probe-offer") { ProbeOfferShot() }
    @Test fun 探针更新中() = shot("res-08-probe-run") { ProbeRunShot() }
    @Test fun 探针更新完成() = shot("res-09-probe-done") { ProbeDoneShot() }
    @Test fun 探针长按菜单() = shot("res-10-probe-menu") { ProbeMenuShot() }
    @Test fun 探针单台更新() = shot("res-11-probe-single") { ProbeSingleShot() }
    @Test fun 探针非主账号() = shot("res-12-probe-guest") { ProbeGuestShot() }
    @Test fun GitHub_额度() = shot("res-13-gh-quota") { GhQuotaPageShot() }
    @Test fun GitHub_额度缺权限() = shot("res-14-gh-quota-scope") { GhQuotaPageShot(scope = true) }
}
