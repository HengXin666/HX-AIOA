package com.hengxin.aioa.ui.settings

import com.hengxin.aioa.kit.rememberKitCopy
import com.hengxin.aioa.kit.KitLoading
import com.hengxin.aioa.kit.KitError
import com.hengxin.aioa.kit.KitConfirm
import com.hengxin.aioa.kit.ListGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import com.hengxin.aioa.kit.AlertDialog
import com.hengxin.aioa.kit.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.Paragraph
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.ui.chat.HtmlCard
import com.hengxin.aioa.ui.chat.MarkdownText
import com.hengxin.aioa.ui.chat.MdColors
import com.hengxin.aioa.ui.pview.PluginDetailSlot
import com.hengxin.aioa.ui.pview.PluginViews
import com.hengxin.aioa.ui.pview.ViewDiagFold
import com.hengxin.aioa.ui.pview.rememberViews
import kotlinx.coroutines.launch

private const val TITLE_SP = 18
private const val META_SP = 12
private const val BODY_SP = 13
private val README_MAX = 4000.dp
private val HEAD_ICON = 56.dp
// 服务端返回新 id (旧 id gh / todo 只作路径别名)
private const val GH_ID = "hengxin666.gh"
private const val TODO_ID = "hengxin666.todo"

/** 插件详情: 介绍 (Markdown 或沙箱 HTML), 安装 / 卸载; 刚装完只给一句话接入与复制。 */
@Composable
fun PluginDetailPage(id: String, onBack: () -> Unit, onChanged: () -> Unit, openGroup: (String) -> Unit, send: PluginSend = { _, _ -> false }, views: PluginViews? = null) {
    val c = Aioa.colors
    val context = LocalContext.current
    val api = PluginApi(context)
    val scope = rememberCoroutineScope()
    val pv = rememberViews(views)
    var detail by remember(id) { mutableStateOf<PluginDetail?>(null) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    // 一句话里带密钥, 只放内存, 离开页面就没了
    var line by remember(id) { mutableStateOf<String?>(null) }
    var confirm by rememberSaveable { mutableStateOf(false) }
    // 待确认的高危操作: 放行 (allow) 或启用 (enable)
    var risky by remember { mutableStateOf<String?>(null) }
    val reload = {
        scope.launch {
            api.detail(id).onSuccess { detail = it; error = null }.onFailure { error = it.message }
        }
    }
    val pushed by PluginEvents.rev.collectAsState()
    val compat by PluginEvents.compat.collectAsState()
    // 低于支持窗口时新功能灰掉: 只能看, 不能放行 / 启用 / 安装
    val limited = compat?.limited == true
    LaunchedEffect(id, pushed) {
        reload()
        // 命令区读全局缓存: 进详情时顺手刷新一次 (启用后立刻能看到它的命令)
        PluginCommands.cache.refresh(context)
    }
    val perform = { block: suspend () -> Result<Unit> ->
        busy = true
        scope.launch {
            block().onSuccess { onChanged(); reload() }.onFailure { error = it.message }
            busy = false
        }
    }
    val d = detail
    SettingsPageFrame(d?.entry?.name ?: "插件", onBack) {
        // #925 安卓片 A2: 详情还没取到就失败是 KitError + 重试 (同 Web 与 hxoa 面板); 已有详情后的失败仍是一行
        if (d == null) {
            val err = error
            if (err == null) KitLoading()
            else SettingsGroup { KitError(err, Modifier.padding(horizontal = 16.dp, vertical = 12.dp), title = "插件详情没取到", onRetry = { error = null; reload() }) }
            return@SettingsPageFrame
        }
        error?.let { SettingsGroup { NoteRow(it, c.danger) } }
        val e = d.entry
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            PluginIcon(e.icon, e.iconUrl, HEAD_ICON)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(e.name, c.text, TITLE_SP, weight = FontWeight.SemiBold)
                val ver = when {
                    e.outdated -> "已装 v${e.installed?.version}, 已放行 v${e.allowed?.version}"
                    e.allowed == null -> "v${e.version} · 待放行"
                    else -> "v${e.allowed.version}"
                }
                Text(listOf(ver, e.author).filter { it.isNotEmpty() }.joinToString(" · "), c.textSecondary, META_SP)
            }
        }
        if (e.summary.isNotEmpty()) Paragraph(e.summary, c.text, BODY_SP + 1)
        // 展示 (#203): 分类与标签, 截图, 分面与适用范围
        ShowTags(e)
        PluginGallery(d.gallery)
        FacetsGroup(e)
        e.sourceName?.let { SettingsGroup { NoteRow("来自第三方市场源 $it, 内容由源的作者维护, 放行前看清它要的权限。", c.textSecondary) } }
        if (d.gone) SettingsGroup { NoteRow("市场里已经没有这个插件, 这里是放行时存下的版本, 可以撤销或卸载。", c.textSecondary) }
        val installed = e.installed
        line?.let { Handoff(it) }
        if (limited) SettingsGroup { NoteRow(compat?.msg ?: "App 版本过旧, 请更新", c.danger) }
        if (e.dev && d.admin) {
            val hint = if (e.foreign) "别的管理员在开发模式下装的本地插件, 只有开发者能用。主人可以撤掉它 (比如开发者已经不是管理员)。"
            else "开发模式装的本地插件, 只有你看得到。重新上传即换版本, 装了 Agent 的会立即换上新提示词。"
            // 撤掉在页底危险操作组 (#925 A3)
            SettingsGroup(if (e.foreign) "别人开发中" else "开发中") { NoteRow(hint, c.textSecondary) }
        } else AllowGroup(d, busy || limited) { act ->
            if (act && d.risky.isNotEmpty()) { risky = ACT_ALLOW } else { perform { if (act) api.allow(id, d.digest) else api.revoke(id) } }
        }
        TrustGroup(d, !busy && !limited) { on, major -> perform { api.setTrust(id, on, major).map { } }; Unit }
        if (e.foreign) {
            Paragraph("这是别人的开发插件, 只能撤掉, 不能启用或安装。", c.textSecondary, BODY_SP)
        } else if (installed == null && e.allowed == null) {
            if (!d.admin) Paragraph("管理员还没放行这个插件, 放行后才能启用。", c.textSecondary, BODY_SP)
        } else if (d.agentless || !d.owner) {
            EnableGroup(d, !busy && !limited) { on -> if (on && d.risky.isNotEmpty()) { risky = ACT_ENABLE } else { perform { api.setEnabled(id, on) } } }
        } else if (installed == null) {
            PrimaryAction(if (busy) "安装中..." else "安装", enabled = !busy && !limited) {
                busy = true
                scope.launch {
                    api.install(id).onSuccess { line = it; onChanged(); reload() }.onFailure { error = it.message }
                    busy = false
                }
            }
        } else {
            SettingsGroup("已安装") {
                if (installed.channel.isNotEmpty()) {
                    InfoRow("群", installed.channel)
                    RowDivider(false)
                }
                ActionRow(
                    if (busy) "更新中..." else if (e.outdated) "更新到 v${e.allowed?.version}" else "重新应用放行的版本",
                    "refresh-cw",
                    enabled = !busy,
                ) {
                    busy = true
                    scope.launch {
                        api.update(id).onSuccess { onChanged(); reload() }.onFailure { error = it.message }
                        busy = false
                    }
                }
                RowDivider(false)
                SwitchRow("自动更新", installed.auto, "管理员放行新版后自动换上, Agent 长连会立即收到。群, 密钥, 待办都不变。") { on ->
                    scope.launch { api.setAuto(id, on).onSuccess { reload() }.onFailure { error = it.message } }
                }
                if (installed.channel.isNotEmpty()) {
                    RowDivider(false)
                    ActionRow("打开群", "messages-square") { openGroup(installed.channel) }
                }
            }
        }
        ChoiceGroup(d, !busy && !limited) { point, plugin -> perform { api.choose(point, plugin) }; Unit }
        // 扩展点 (#176): 命令与设置, 插件没声明或接口没有时整个区不显示
        if (!e.foreign) {
            PluginCommandsGroup(id, installed?.channel?.ifEmpty { null } ?: pluginChannel(id), send)
            PluginSettingsGroup(id, pushed)
            // 插槽 plugin.detail (#214): 选项之外的状态段 (账号, 额度), 每个挂载一段折叠; 批量接口只取本插件的
            PluginDetailSlot(id, pv)
            // 界面诊断 (#214): 主账号看本插件界面最近的校验错误与写法告警, 没有就不显示
            ViewDiagFold(id)
        }
        // GitHub 授权没有 Agent: 启用后在这里授权
        if (id == GH_ID && d.enabled) GhSection()
        if (installed != null && id == TODO_ID && installed.channel.isNotEmpty()) TodoExtSection(installed.channel)
        ListGroup {
            Column(Modifier.padding(16.dp)) {
                if (d.html) HtmlCard(d.readme, maxHeight = README_MAX)
                else MarkdownText(d.readme, MdColors(c.text, c.textSecondary, c.accent, c.surfaceAlt))
            }
        }
        // 危险操作 (#925 安卓片 A3, 对齐 Web 详情页与 hxoa 面板的 border-destructive 区块): 撤掉 / 撤销放行 / 卸载集中在页底一组, 各自的确认照旧
        val devDrop = e.dev && d.admin
        val canRevoke = !devDrop && d.admin && e.allowed != null
        val canUninstall = !e.foreign && installed != null && !d.agentless && d.owner
        if (devDrop || canRevoke || canUninstall) SettingsGroup("危险操作") {
            if (devDrop) ActionRow("撤掉", "trash-2", danger = true, enabled = !busy) {
                busy = true
                // 成功后再离开, 离开页面会取消这里的协程
                scope.launch { (if (e.foreign) api.revoke(id) else api.devRemove(id)).onSuccess { onChanged(); onBack() }.onFailure { error = it.message; busy = false } }
            }
            if (canRevoke) ActionRow("撤销放行", "shield-off", danger = true, enabled = !busy && !limited) { perform { api.revoke(id) } }
            if (canUninstall) ActionRow("卸载", "trash-2", danger = true, enabled = !busy) { confirm = true }
        }
    }
    risky?.let { act ->
        RiskyDialog(d?.entry?.name.orEmpty(), if (act == ACT_ALLOW) "放行" else "启用", d?.risky.orEmpty(), { risky = null }) {
            perform { if (act == ACT_ALLOW) api.allow(id, d?.digest) else api.setEnabled(id, true) }
        }
    }
    KitConfirm(
        confirm, "卸载 ${d?.entry?.name.orEmpty()}?", {
            api.uninstall(id).getOrThrow()
            line = null
            onChanged()
            reload()
        }, { confirm = false },
        action = "卸载", description = "会作废它的 Agent 密钥并移除工作台面板。群里的消息和待办保留, 重新安装能接上。", danger = true,
    )
}

private const val ACT_ALLOW = "allow"
private const val ACT_ENABLE = "enable"

/** 管理员才看到: 放行 (或放行市场新版) 与撤销放行。act = true 放行, false 撤销。 */
@Composable
private fun AllowGroup(d: PluginDetail, busy: Boolean, onAct: (Boolean) -> Unit) {
    if (!d.admin) return
    val e = d.entry
    val risky = e.allowed?.risky.orEmpty()
    val hint = if (risky.isEmpty()) "放行后所有账号都能自己启用; 白名单里每个插件只有一个版本。" else "含高危权限: ${risky.joinToString(", ")}。"
    SettingsGroup("管理员", hint) {
        if (e.pending) {
            ActionRow(if (e.allowed == null) "放行 v${e.version}" else "放行新版 v${e.version}", "shield-check", enabled = !busy) { onAct(true) }
        }
        // 撤销放行在页底危险操作组 (#925 A3); 这里只写已放行的版本
        e.allowed?.let { if (!e.pending) InfoRow("已放行", "v${it.version}") }
    }
}

/** 刚装完: 只有一句话接入 (#534) 与复制, 装法, 密钥, 任务都在它指向的网页指引里。 */
@Composable
private fun Handoff(line: String) {
    SettingsGroup("发给你的 Agent") {
        NoteRow(line, mono = true)
        RowDivider(indent = false)
        CopyRow("复制", line)
    }
}

@Composable
private fun CopyRow(label: String, text: String) {
    val copy = rememberKitCopy()
    var copied by remember { mutableStateOf(false) }
    ActionRow(if (copied) "已复制" else label, "copy") {
        copy(text)
        copied = true
    }
}
