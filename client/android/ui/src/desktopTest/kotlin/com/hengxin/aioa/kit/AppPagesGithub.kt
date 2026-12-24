package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.ui.pview.PvJson
import java.io.File
import org.json.JSONObject

// 复刻 app/.../ui/GithubRepoPage 的排法 (布局 v2); GitHub 页本身是插件界面, 用样例真界面渲染
private const val ROW_SP = 15
private const val META_SP = 12

@Composable
private fun Head(title: String, note: String = "", trailing: @Composable () -> Unit = {}) {
    val c = Aioa.colors
    Row(Modifier.padding(top = 16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, c.text, ROW_SP, Modifier.weight(1f), FontWeight.SemiBold)
        if (note.isNotEmpty()) Text(note, c.textSecondary, META_SP)
        trailing()
    }
}

@Composable
private fun GhRowShot(icon: String, title: String, meta: String, value: String = "", status: String = "", tint: androidx.compose.ui.graphics.Color = Aioa.colors.text, valueColor: androidx.compose.ui.graphics.Color = Aioa.colors.text) =
    KitRow(title, meta, value = value, status = status, valueColor = valueColor, lead = { GlassGlyph(icon, tint) }, onClick = {})

@Composable
private fun CiCard(ok: Int, failed: Int, scope: String, caption: String) {
    val c = Aioa.colors
    val n = (ok + failed).toFloat()
    DataCard("circle-play", "CI 成功率", "${ok * 100 / (ok + failed)}", unit = "%", meta = scope, delta = if (failed > 0) "$failed 失败" else "全部通过",
        deltaTone = if (failed > 0) c.danger else c.success, caption = caption, accent = chartPalette().green) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
            RingMeter(listOf(TickPart(ok / n, c.success, "成功"), TickPart(failed / n, c.danger, "失败"))) { BigNumber("$ok/${ok + failed}", sizeSp = 17) }
        }
    }
}

// GitHub 页 (#1361): 整页是 github 插件的界面, 宿主只画插槽外框 (同 App GithubPage 的 PluginSlotBlocks: 每个挂载一张 KitBlock);
// 样例是 server/test/github-page-view.test.ts 出的真界面 (protocol/fixtures/plugin-view/github-page.json), 不再复刻手写页
val GH_PAGE_FX = JSONObject(File("../../../protocol/fixtures/plugin-view/github-page.json").readText())

object GhPageNoHost : PvHost {
    override fun now() = 0L
    override fun local(ts: Long, fmt: String) = "12-24"
    override fun act(action: PvAction, form: Map<String, Any>?, done: (Boolean) -> Unit) = done(true)
    override fun open(url: String) {}
}

/** 插槽里的一个挂载: 外框标题与图标同 plugin.json 的挂载, 内容是样例里那份界面。 */
@Composable
private fun GhMount(title: String, icon: String, key: String) =
    KitBlock(title, icon = icon) { PluginViewBody(PvJson.view(GH_PAGE_FX.getJSONObject(key)), GhPageNoHost) }

/** GitHub 页: res.detail (Actions 额度, 仓库与 CI) 在上, overview.card (今天) 在下。 */
@Composable
fun GithubPluginPage() {
    KitPage("GitHub", Modifier.fillMaxSize(), onBack = {}) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(Aioa.metrics.gap)) {
            GhMount("Actions 额度", "gauge", "quota")
            GhMount("仓库", "github", "repos")
            GhMount("GitHub 今天", "github", "today")
        }
    }
}

/** 选择仓库: 本插件的 app.page (同 App PluginSlotPage: KitPage 标题 = 挂载 title, 说明 = summary)。 */
@Composable
fun GithubPluginPickPage() {
    KitPage("选择仓库", Modifier.fillMaxSize(), subtitle = "勾选要在 GitHub 页显示的仓库", icon = "list-checks", onBack = {}) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            PluginViewBody(PvJson.view(GH_PAGE_FX.getJSONObject("pick")), GhPageNoHost)
        }
    }
}

/** 单仓库页: 仓库头读数, CI 成功率, 走势, 分段芯片, CI 运行 KitRowGroup。 */
@Composable
fun GithubRepoPageShot() {
    val c = Aioa.colors
    val p = chartPalette()
    PageFrame("HX-AIOA", {}, action = PageAction("在 GitHub 打开", "external-link") {}) {
        Card {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                GlassGlyph("github")
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text("HengXin666/HX-AIOA", c.text, ROW_SP, weight = FontWeight.Medium)
                    Text("自建", c.textSecondary, META_SP)
                }
            }
            Paragraph("一个人的全能办公台: 群聊, Agent, 资源与插件", c.text, 14)
            Readouts(listOf(Readout("星", "128"), Readout("PR", "3"), Readout("Issue", "5"), Readout("未合入", "2")), Modifier.padding(top = 8.dp))
            Text("HengXin666 推送到 main · 12 分钟前", c.textSecondary, META_SP)
        }
        CiCard(12, 2, "最近 14 次", "最新 安卓构建 · hxoa/oa3-and-inner-res · 3 分钟前")
        Head("走势") { Chip("14 天", true) {}; Chip("12 周", false) {}; Chip("详细", false) {} }
        DataCard("git-commit-horizontal", "提交", "61", unit = "次", meta = "14 天 · 次", delta = "日均 4.4", caption = "最多 11-25 · 12 次", accent = p.primary) {
            FocusBars(GH_COMMITS, it, labels = GH_TICKS, target = 4.4f)
        }
        Row(Modifier.padding(top = 8.dp).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("动态", "历史", "未合入 2", "PR 3", "Issue 5", "CI 14").forEachIndexed { i, s -> Chip(s, i == 5) {} }
        }
        KitRowGroup {
            GhRowShot("circle-play", "安卓构建", "hxoa/oa3-and-inner-res", value = "成功", status = "3 分钟前", tint = c.success, valueColor = c.success)
            GhRowShot("circle-play", "服务端测试", "main", value = "失败", status = "1 小时前", tint = c.danger, valueColor = c.danger)
            GhRowShot("circle-play", "commit-lint", "main", value = "成功", status = "1 小时前", tint = c.success, valueColor = c.success)
        }
    }
}
