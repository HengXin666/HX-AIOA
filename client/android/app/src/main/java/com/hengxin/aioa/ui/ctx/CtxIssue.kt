package com.hengxin.aioa.ui.ctx

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitField
import com.hengxin.aioa.kit.KitFieldType
import com.hengxin.aioa.kit.KitForm
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.CTX_TRIGGER_MENTION
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxGrantIssued
import com.hengxin.aioa.proto.CtxMention
import com.hengxin.aioa.proto.CtxPerm
import com.hengxin.aioa.proto.CtxScope
import com.hengxin.aioa.proto.CtxScopeKind
import kotlinx.coroutines.launch

private const val F_NAME = "name"
private const val F_KIND = "kind"
private const val F_FILTER = "filter"
private const val F_TTL = "ttl"
private const val NO_FILTER = ""
private const val ROOM_LIMIT = 30

/** 表单的值: 校验通过给出请求, 否则给第一条要改的地方。 */
data class CtxIssueDraft(
    val name: String = "",
    val kind: CtxScopeKind = CtxScopeKind.ROOM,
    val target: String? = null,
    val perms: Set<CtxPerm> = setOf(CtxPerm.READ, CtxPerm.LISTEN, CtxPerm.SEND),
    val filter: String = NO_FILTER,
    val ttl: String = "",
    val mention: CtxMention = CtxMention.DEFAULT,
) {
    fun problem(): String? {
        val n = name.trim()
        val days = ttl.trim().takeIf { it.isNotEmpty() }?.toIntOrNull()
        return when {
            n.isEmpty() || n.length > Ctx.NAME_MAX -> "名称 1 到 ${Ctx.NAME_MAX} 字"
            target == null -> "选一个范围"
            perms.isEmpty() -> "至少给一个权限"
            mentionProblem(mention) != null -> mentionProblem(mention)
            ttl.isNotBlank() && (days == null || days !in 1..Ctx.TTL_MAX_DAYS) -> "有效期 1 到 ${Ctx.TTL_MAX_DAYS} 天"
            else -> null
        }
    }

    fun request(): CtxGrantCreate? = if (problem() != null) null else CtxGrantCreate(
        name.trim(), CtxScope.of(kind, target!!), CtxPerm.entries.filter { it in perms }, listOf(CTX_TRIGGER_MENTION),
        filter.ifEmpty { null }, ttl.trim().toIntOrNull(), mention.takeIf { CtxPerm.LISTEN in perms },
    )
}

/** 颁发: 名称, 范围 (四档), 权限, 过滤器, 有效期; 成功后换成只显示一次的结果页。room 是群资料一键颁发预填的群, ttlDefault 是实例默认有效期 (主人才知道)。 */
@Composable
fun CtxIssuePage(
    api: CtxApi,
    options: List<CtxScopeOption>,
    filters: List<CtxFilter>?,
    onIssued: (CtxGrantIssued) -> Unit,
    room: String? = null,
    ttlDefault: Int? = null,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var d by remember { mutableStateOf(CtxIssueDraft(target = room)) }
    val ttlHint = ttlDefault ?: Ctx.TTL_DEFAULT_DAYS
    var err by remember { mutableStateOf<String?>(null) }
    val kinds = CtxScopeKind.entries.filter { k -> options.any { it.scope.kind == k } }
    val fields = listOf(
        KitField(F_NAME, "名称", placeholder = "如 Codex", hint = "群里 @ 它时用这个名字"),
        KitField(F_KIND, "范围", KitFieldType.Select, options = kinds.map { it.wire to scopeKindLabel(it) }),
    )
    val values = mapOf<String, Any>(F_NAME to d.name, F_KIND to d.kind.wire)
    KitPage("颁发令牌", subtitle = CTX_TITLE, onBack = onBack) {
        KitForm(fields, values, { k, v ->
            when (k) {
                F_NAME -> d = d.copy(name = v.toString().take(Ctx.NAME_MAX))
                F_KIND -> CtxScopeKind.of(v.toString())?.let { if (it != d.kind) d = d.copy(kind = it, target = null) }
            }
        })
        ScopeChooser(options.filter { it.scope.kind == d.kind }, d.target) { d = d.copy(target = it) }
        KitForm(
            CtxPerm.entries.map { KitField(it.wire, permLabel(it), KitFieldType.Switch) } + listOf(
                KitField(F_FILTER, TEXT_FILTER, KitFieldType.Select, options = listOf(NO_FILTER to TEXT_NO_FILTER) + filters.orEmpty().map { it.id to it.name }),
                KitField(F_TTL, "有效期 (天)", KitFieldType.Number, placeholder = "$ttlHint", hint = "留空按默认 $ttlHint 天, 最长 ${Ctx.TTL_MAX_DAYS}"),
            ),
            CtxPerm.entries.associate { it.wire to (it in d.perms) as Any } + mapOf(F_FILTER to d.filter, F_TTL to d.ttl),
            { k, v ->
                val p = CtxPerm.of(k)
                when {
                    p != null -> d = d.copy(perms = if (v == true) d.perms + p else d.perms - p)
                    k == F_FILTER -> d = d.copy(filter = v.toString())
                    k == F_TTL -> d = d.copy(ttl = v.toString().filter(Char::isDigit))
                }
            },
        )
        if (CtxPerm.LISTEN in d.perms) MentionForm(d.mention) { d = d.copy(mention = it) }
        if (filters == null) KitNotice("过滤器列表还没拉到, 颁发前请先确认要不要选过滤器。", KitTone.Warning)
        if (CtxPerm.SEND in d.perms) KitNotice(CTX_SEND_NOTE, KitTone.Warning, title = "回帖")
        err?.let { KitNotice(it, KitTone.Danger, title = "没有颁发") }
        KitActions(
            listOf(
                KitButton(TEXT_ISSUE, KitTone.Primary, icon = CTX_ICON) { done ->
                    val req = d.request()
                    if (req == null) { err = d.problem(); done() } else scope.launch {
                        api.issue(req).onSuccess { err = null; onIssued(it) }.onFailure { err = it.message }
                        done()
                    }
                },
            ),
        )
    }
}

/** 范围的具体对象: 一列可点的行, 选中的标 "已选"; 单群多时只列最近活跃的, 更早的群用项目或域的范围。 */
@Composable
private fun ScopeChooser(options: List<CtxScopeOption>, picked: String?, pick: (String) -> Unit) {
    if (options.isEmpty()) {
        KitQuiet("这一档还没有可选的对象", icon = "folder")
        return
    }
    if (options.first().scope is CtxScope.Room && options.size > ROOM_LIMIT) KitText("只列最近活跃的 $ROOM_LIMIT 个群", size = com.hengxin.aioa.kit.KitTextSize.S)
    KitRowGroup {
        val rooms = options.firstOrNull()?.scope is CtxScope.Room
        // 预填的群不在最近活跃里也要列出来, 否则看不出已选
        val shown = if (rooms) (options.take(ROOM_LIMIT) + options.filter { it.scope.target == picked }).distinct() else options
        shown.forEachIndexed { i, o ->
            val on = o.scope.target == picked
            KitRow(o.title, o.sub, divider = i > 0, value = if (on) "已选" else null, valueTone = KitTone.Primary, onClick = { pick(o.scope.target) })
        }
    }
}

/** 颁发结果: 明文令牌与接入语只此一次, 关掉后不能再看; 不写日志, 复制时标为敏感内容。 */
@Composable
fun CtxIssuedPage(issued: CtxGrantIssued, onDone: () -> Unit) {
    val context = LocalContext.current
    KitPage("令牌已颁发", subtitle = issued.grant.name, onBack = onDone) {
        KitNotice("明文令牌只显示这一次, 关掉后不能再看。复制接入语交给${CTX_TAG}, 它会装好 CLI 并在后台监听。", KitTone.Warning, title = "只显示一次")
        KitBlock("接入语", icon = "terminal") {
            CodeBlock(issued.prompt, lineNumbers = false, wrap = true)
            KitActions(listOf(KitButton("复制接入语", KitTone.Primary, icon = "copy") { done -> copySecret(context, issued.prompt); done() }), small = true)
        }
        KitBlock(TEXT_TOKEN, icon = CTX_ICON) {
            CodeBlock(issued.token, lineNumbers = false, wrap = true)
            KitActions(listOf(KitButton("复制令牌", icon = "copy") { done -> copySecret(context, issued.token); done() }), small = true)
        }
        KitActions(listOf(KitButton("完成") { done -> done(); onDone() }))
    }
}

private fun copySecret(context: Context, text: String) {
    val clip = ClipData.newPlainText(CTX_TITLE, text)
    clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
    Capsule.show("已复制")
}
