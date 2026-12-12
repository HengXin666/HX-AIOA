package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.cloudagent.CA_GATEWAY_DROP_NOTE
import com.hengxin.aioa.ui.cloudagent.CaGateway
import com.hengxin.aioa.ui.cloudagent.GatewaysBody
import com.hengxin.aioa.ui.cloudagent.GatewaysView
import com.hengxin.aioa.ui.cloudagent.caGatewayDropTitle
import com.hengxin.aioa.ui.hxoa.HXOA_DROP_NOTE
import com.hengxin.aioa.ui.hxoa.HxoaConn
import com.hengxin.aioa.ui.hxoa.HxoaReach
import com.hengxin.aioa.ui.hxoa.HxoaSheetBody
import com.hengxin.aioa.ui.hxoa.HxoaSheetView
import com.hengxin.aioa.ui.hxoa.HxoaState
import com.hengxin.aioa.ui.hxoa.HxoaToken
import com.hengxin.aioa.ui.hxoa.HxoaWs
import com.hengxin.aioa.ui.hxoa.hxoaDropTitle
import org.jetbrains.skia.EncodedImageFormat
import java.io.File
import kotlin.test.Test

// 云 Agent 对话页 + 号托盘的 "本机工作区" 浮层与 "管理接入" 叠加层 (#626 #630): 渲染 App 的真画法 HxoaSheetBody / GatewaysBody (app/src/pages), 状态是假的; 出图参数同 AppShotsCtxTest
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val SETTLE_MS = 1600L
private const val FRAME_MS = 100L
private const val OUT = "build/outputs/roborazzi/app"
private const val WALL_DIM = 0.35f

private val CONN = HxoaConn("h1", "本机", "http://127.0.0.1:7788", "hxoad/2.10.0", "https://fs.example.com", null, false)
private val TOKENS = listOf(
    HxoaToken("t1", "zhu-li-hao", true, null, 12, "hxoa/zhu-li-hao", null, 0, home = "w9"),
    HxoaToken("t2", "writer", false, "11-29 18:30", 3, null, null, 0),
)
private val STATE = HxoaState(
    "hxoad/2.10.0", "https://fs.example.com", "cf · up",
    listOf(
        HxoaWs("w1", "HX-AIOA", "/home/loli/code/HX-AIOA", true, true, true, "main", 1, TOKENS, home = "w9"),
        HxoaWs("w2", "HX-Home", "/home/loli/code/HX-Home", true, true, true, "main", 0, emptyList()),
        HxoaWs("w9", "HX-AIOA-home", "/home/loli/code/HX-AIOA-home", false, true, false, null, 0, emptyList(), homeLib = true),
    ),
)
private const val PROMPT = "按照下面连接本机工作区: hxoa --base https://fs.example.com --login hx_7Qm2xxxxxxxxxxxxxxxx (zhu-li-hao)"
private val OPEN = HxoaSheetView(listOf(CONN), state = STATE, ws = "w1", label = "zhu-li-hao")
private val GATEWAYS = listOf(
    CaGateway("g1", "公司云 Agent", "https://agent.example.com", "v1.8.2", null, true),
    CaGateway("g2", "家里 NAS", "https://nas.example.com:8443", null, "连不上: 连接超时", true),
)

/** 同 App HxoaSheet: 对话页上的底部琉璃浮层 (ShotSheet 同窗口摆, 确认框才能叠在它上面), 内容是 App 真画法。 */
@Composable
private fun HxoaShot(v: HxoaSheetView) {
    ShotSheet({}) {
        Column(Modifier.padding(horizontal = 14.dp).padding(top = 14.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // home 库那行在 App 里是可改的 HomePickRow (要接口), 这里画它收起时的样子
            HxoaSheetBody(v, homeRow = { cur, st -> KitRow("关联 home 库", st.workspaces.firstOrNull { it.id == cur.home }?.name ?: "不关联", status = if (cur.home != null) "已关联" else "", subLines = 2) })
        }
    }
}

/** 同 App KitConfirm 打开时: 遮罩 + 居中确认卡 (Dialog 窗口画不进场景, 用 KitConfirmPreview 同窗口摆)。 */
@Composable
private fun ConfirmOver(page: @Composable () -> Unit, title: String, note: String) {
    Box(Modifier.fillMaxSize()) {
        page()
        Box(Modifier.fillMaxSize().background(MatColor.shade.copy(alpha = Liuli.DIALOG_SCRIM)))
        Box(Modifier.align(Alignment.Center).padding(horizontal = 24.dp)) { KitConfirmPreview(title, note, "删除", danger = true) }
    }
}

class AppShotsHxoaTest {
    private fun shot(name: String, page: @Composable () -> Unit) {
        val out = File(OUT).apply { mkdirs() }
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        val palette = liuliPalette(liuliSource(wall))
        val scene = ImageComposeScene((W * SCALE).toInt(), (H * SCALE).toInt(), Density(SCALE)) {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                AioaTheme(Appearance(dark = true, liuli = palette)) {
                    WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { LiuliPage { page() } } }
                }
            }
        }
        var t = 0L
        while (t < SETTLE_MS) { scene.render(t * 1_000_000); t += FRAME_MS }
        File(out, "$name-dark.png").writeBytes(scene.render(SETTLE_MS * 1_000_000).encodeToData(EncodedImageFormat.PNG)!!.bytes)
        scene.close()
    }

    // 本机工作区: 工作区一列 (项目与 home 库分开), 展开 HX-AIOA 的令牌; 看连接提示后正在验证 / 公网可达 / 不通 (仍然复制, 仍然放进输入框); 删令牌确认; 读不到工作区 (重试)
    @Test fun 本机工作区列表() = shot("45-ca-hxoa-list") { HxoaShot(OPEN) }
    @Test fun 本机工作区正在验证() = shot("45-ca-hxoa-checking") { HxoaShot(OPEN.copy(prompt = PROMPT, reach = HxoaReach.Checking)) }
    @Test fun 本机工作区公网可达() = shot("45-ca-hxoa-ok") { HxoaShot(OPEN.copy(prompt = PROMPT, reach = HxoaReach.Ok(12))) }
    @Test fun 本机工作区公网不通() = shot("45-ca-hxoa-bad") { HxoaShot(OPEN.copy(prompt = PROMPT, reach = HxoaReach.Bad("https://fs.example.com: Unable to resolve host"))) }
    @Test fun 本机工作区删令牌确认() = shot("45-ca-hxoa-drop") { ConfirmOver({ HxoaShot(OPEN) }, hxoaDropTitle("zhu-li-hao"), HXOA_DROP_NOTE) }
    @Test fun 本机工作区读失败() = shot("45-ca-hxoa-error") { HxoaShot(HxoaSheetView(listOf(CONN), loadErr = "hxoad 没有回应 (502)", label = "zhu-li-hao")) }

    // 管理接入: 两条接入 (一条连不上标红), 改名就地编辑, 删接入确认
    @Test fun 管理接入() = shot("46-ca-gateways") { ShotDialog({}) { GatewaysBody(GatewaysView(GATEWAYS)) } }
    @Test fun 管理接入改名() = shot("46-ca-gateways-rename") { ShotDialog({}) { GatewaysBody(GatewaysView(GATEWAYS, renaming = "g1")) } }
    @Test fun 管理接入删除确认() = shot("46-ca-gateways-drop") { ConfirmOver({ ShotDialog({}) { GatewaysBody(GatewaysView(GATEWAYS)) } }, caGatewayDropTitle("家里 NAS"), CA_GATEWAY_DROP_NOTE) }
}
