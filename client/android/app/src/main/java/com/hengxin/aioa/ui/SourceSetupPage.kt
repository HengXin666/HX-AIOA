package com.hengxin.aioa.ui

import com.hengxin.aioa.ui.settings.GlassMetaGroup
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.browser.Browser
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.Chip
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.GlassBox
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitFold
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitSteps
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.SectionTitle
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text

private const val HINT_SP = 12
private const val COPY = "复制"
private const val GITHUB_WEB = "https://github.com/"
private val REPO = Regex("^[\\w.-]+/[\\w.-]+$")
private val SPIN = 18.dp

/**
 * S15 第三步: 一行接入 (curl, 右上复制) + 等待第一条消息 (到达变 "收到: …" success 字) + 主键 "完成"。
 * key 与 secret 只在这里出现一次; GitHub 走 Webhook 步骤, 其它类型的 Webhook 地址收在 "其他接法" 里。
 */
@Composable
fun SourceResult(state: SourcesState) {
    val setup = state.created ?: return
    val github = setup.source.type == Constants.SOURCE_GITHUB
    SubPage("接入 ${setup.source.name}", { state.back() }) {
        state.error?.let { ErrorCard(it) }
        KitSteps(ADD_STEPS, ADD_STEPS, label = "一行接入, 等第一条消息", live = state.connected == null)
        Waiting(state.connected, github)
        if (github) GithubSteps(setup) else OneLine(setup)
        KitNotice(
            "离开本页后无法再查看, 请现在复制保存。丢了就删掉重建一个同名来源, 旧 key 随之失效。" +
                if (setup.secret.isEmpty()) " 服务端没有配置 TOKEN_SECRET, 只能用带 ?key= 的地址。" else "",
            KitTone.Warning, title = "key 只显示这一次",
        ) { Chip(if (state.busy) "重建中..." else "删掉重建", false) { if (!state.busy) state.recreate() } }
        HxButton("完成", { state.back() }, Modifier.fillMaxWidth(), size = HxButtonSize.Lg)
    }
}

@Composable
private fun Waiting(connected: String?, github: Boolean) {
    val c = Aioa.colors
    GlassMetaGroup {
        if (connected != null) {
            MetaRow("收到: $connected", "已接入, 消息会进总线", lead = { GlassGlyph("check", c.success) }, value = "已连接", valueColor = c.success)
        } else {
            val hint = if (github) "在 GitHub 保存 Webhook 后会立即发一次 ping" else "跑一下上面那行, 或按其他接法配置好"
            MetaRow("等待第一条消息…", hint, lead = { GlassBox { Spinner(SPIN) } })
        }
    }
}

@Composable
private fun OneLine(setup: SourceSetup) {
    val context = LocalContext.current
    val server = remember { ConfigStore.read(context)?.server.orEmpty().trim().trimEnd('/') }
    val curl = "curl -X POST $server/${Constants.EVENTS_PATH} \\\n  -H \"Authorization: Bearer ${setup.key}\" \\\n  -H \"Content-Type: application/json\" \\\n  -d '{\"title\":\"hello\"}'"
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("一行接入", Aioa.colors.text, 15, Modifier.weight(1f), FontWeight.SemiBold)
            HxButton(COPY, { copy(context, curl) }, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "copy")
        }
        CodeBlock(curl, Modifier.fillMaxWidth(), lineNumbers = false)
    }
    KitFold("其他接法", "Webhook 地址, key 与签名 secret") {
        Column {
            setup.hookUrl?.let { url ->
                CopyRow("Webhook 地址 (带 key)", withKey(url, setup.key))
                CopyRow("Webhook 地址 (key 放 Bearer)", url)
            }
            CopyRow("key", setup.key)
            if (setup.secret.isNotEmpty()) CopyRow("webhookSecret (HMAC 签名用)", setup.secret)
        }
        setup.kind?.setup?.let { Paragraph(it, Aioa.colors.textSecondary, HINT_SP, modifier = Modifier.padding(16.dp)) }
    }
}

@Composable
private fun GithubSteps(setup: SourceSetup) {
    val context = LocalContext.current
    val repo = setup.source.subject?.takeIf { REPO.matches(it) }
    val noSecret = setup.secret.isEmpty()
    val payload = if (noSecret) withKey(setup.hookUrl.orEmpty(), setup.key) else setup.hookUrl.orEmpty()
    Column {
        SectionTitle("在 GitHub 添加 Webhook")
        GlassMetaGroup {
            Step(1, "打开 Settings → Webhooks → Add webhook", repo ?: "没填 owner/repo, 在浏览器里打开你的仓库") {
                Chip(if (repo != null) "打开" else "GitHub", false) { Browser.open(context, if (repo != null) "$GITHUB_WEB$repo/settings/hooks/new" else GITHUB_WEB) }
            }
            Step(2, "Payload URL", payload) { Chip(COPY, false) { copy(context, payload) } }
            Step(3, "Content type", "选 application/json")
            Step(4, "Secret", if (noSecret) "留空, 由地址里的 key 校验" else "点右侧复制") {
                if (!noSecret) Chip(COPY, false) { copy(context, setup.secret) }
            }
            Step(5, "事件与保存", "选 Send me everything, 点 Add webhook")
        }
    }
}

@Composable
private fun Step(n: Int, title: String, meta: String, end: (@Composable () -> Unit)? = null) {
    MetaRow(title, meta, lead = { GlassBox { Text("$n", Aioa.colors.text, 15, weight = FontWeight.SemiBold) } }, end = end)
}

@Composable
private fun CopyRow(title: String, value: String) {
    val context = LocalContext.current
    MetaRow(title, value.ifEmpty { "(空)" }, end = { Chip(COPY, false) { copy(context, value) } })
}

private fun withKey(url: String, key: String): String =
    if (url.isEmpty()) "" else "$url?${Constants.QUERY_KEY}=${Uri.encode(key)}"

private fun copy(context: Context, value: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(COPY, value))
    Capsule.show("已复制")
}
