package com.hengxin.aioa.ui.ctx

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitFact
import com.hengxin.aioa.kit.KitFacts
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitQuiet
import com.hengxin.aioa.kit.KitRow
import com.hengxin.aioa.kit.KitRowGroup
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxInstance
import com.hengxin.aioa.ui.ChatModel
import kotlinx.coroutines.launch

/** 我 → 外接令牌 (#266 #311): 令牌 (颁发, 列表, 吊销) 与过滤器两个页签, 颁发和过滤器编辑在页内叠一层; 主人在令牌页签底部多一组实例设置。 */
@Composable
fun CtxPage(chat: ChatModel, onBack: (() -> Unit)?) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    var nav by remember { mutableStateOf(CtxNav()) }
    BackHandler(enabled = nav.canBack) { nav = nav.pop() }
    var filters by remember { mutableStateOf<List<CtxFilter>?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(tick) {
        api.grants().onSuccess { CtxGrants.set(it); err = null }.onFailure { err = it.message }
        api.filters().onSuccess { filters = it }.onFailure { err = it.message }
    }
    val owner = rememberCtxOwner()
    var inst by remember { mutableStateOf<CtxInstance?>(null) }
    LaunchedEffect(owner) { if (owner) inst = api.instance().getOrNull() }
    val options = rememberScopeOptions(chat)
    val reload: () -> Unit = { tick++ }
    when (val top = nav.top) {
        null -> CtxRoot(api, nav.tab, CtxGrants.mine, filters, options, err, onBack, { nav = nav.select(it) }, { nav = nav.push(it) }, reload) {
            inst?.let { i -> CtxInstanceBlock(api, i) { inst = it } }
        }
        CtxView.Issue -> CtxIssuePage(api, options, filters, { nav = nav.issued(CtxView.Issued(it)); reload() }, ttlDefault = inst?.ttlDays) { nav = nav.pop() }
        is CtxView.Issued -> CtxIssuedPage(top.issued) { nav = nav.pop() }
        is CtxView.Filter -> CtxFilterEditor(
            api, filters.orEmpty().firstOrNull { it.id == top.id }, CtxGrants.mine.orEmpty().count { it.filter == top.id && top.id != null },
            options.filter { it.scope is com.hengxin.aioa.proto.CtxScope.Room }, { nav = nav.pop(); reload() },
        ) { nav = nav.pop() }
    }
}

@Composable
private fun CtxRoot(
    api: CtxApi,
    tab: CtxTab,
    grants: List<CtxGrant>?,
    filters: List<CtxFilter>?,
    options: List<CtxScopeOption>,
    err: String?,
    onBack: (() -> Unit)?,
    select: (CtxTab) -> Unit,
    push: (CtxView) -> Unit,
    reload: () -> Unit,
    instance: @Composable () -> Unit,
) {
    val tokens = tab == CtxTab.TOKENS
    KitPage(CTX_TITLE, subtitle = "让 Codex, Claude Code 等${CTX_TAG} 读群聊上下文, 被 @ 时开工并回帖", icon = CTX_ICON, onBack = onBack, actions = {
        HxButton(
            if (tokens) TEXT_ISSUE else "新建", { push(if (tokens) CtxView.Issue else CtxView.Filter(null)) },
            variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "plus",
        )
    }) {
        err?.let { KitNotice(it, KitTone.Danger, title = "没有拉到") }
        KitTabs(CtxTab.entries.map { KitTab(it.id, it.title) }, tab.id, { id -> CtxTab.entries.firstOrNull { it.id == id }?.let(select) }) { id ->
            if (id == CtxTab.TOKENS.id) GrantList(api, grants, filters.orEmpty(), options, reload)
            else FilterList(filters, grants.orEmpty()) { push(CtxView.Filter(it)) }
        }
        if (tokens) instance()
    }
}

@Composable
private fun GrantList(api: CtxApi, grants: List<CtxGrant>?, filters: List<CtxFilter>, options: List<CtxScopeOption>, reload: () -> Unit) {
    val scope = rememberCoroutineScope()
    val now = System.currentTimeMillis()
    var open by remember { mutableStateOf<String?>(null) }
    var err by remember { mutableStateOf<String?>(null) }
    // 还没拉到 (或失败, 页顶有错误条) 时什么都不画, 免得误报 "还没有"
    if (grants == null) return
    if (grants.isEmpty()) {
        KitQuiet("还没有颁发过令牌。颁发一个给 Codex, Claude Code 等${CTX_TAG}, 它就能按范围读群聊, 被 @ 时开工。", icon = CTX_ICON)
        return
    }
    err?.let { KitNotice(it, KitTone.Danger, title = "吊销失败") }
    KitRowGroup {
        grants.sortedByDescending { it.created }.forEachIndexed { i, g ->
            val expired = g.expired(now)
            KitRow(
                g.name, scopeLabel(g.scope, options), divider = i > 0, dim = expired,
                tags = if (expired) listOf(KitTag("已过期", KitTone.Danger)) else emptyList(),
                facts = listOf(KitFact("权限", g.perms.joinToString(" ") { permLabel(it) }), KitFact("到期", expiresLabel(g, now), if (expired) KitTone.Danger else KitTone.Default)),
                open = open == g.id, onClick = { open = if (open == g.id) null else g.id },
            ) {
                KitFacts(
                    listOf(
                        KitFact(TEXT_FILTER, g.filter?.let { id -> filters.firstOrNull { it.id == id }?.name ?: id } ?: TEXT_NO_FILTER),
                        KitFact(TEXT_ISSUE, ctxDay(g.created)),
                        KitFact("最近使用", ctxWhen(g.used, now)),
                        KitFact("客户端", g.client ?: "-"),
                        KitFact(TEXT_TOKEN, "${g.prefix}..."),
                        KitFact("谁能 @", mentionLabel(g.mention)),
                    ),
                )
                if (!expired) MentionEditor(api, g, reload)
                KitActions(
                    listOf(
                        KitButton("吊销", KitTone.Danger, confirm = "吊销后它的 CLI 立刻失效 (401), 不能恢复。", icon = "trash-2") { done ->
                            scope.launch {
                                api.revoke(g.id).onSuccess { err = null; reload() }.onFailure { err = it.message }
                                done()
                            }
                        },
                    ),
                    small = true,
                )
            }
        }
    }
}

@Composable
private fun FilterList(filters: List<CtxFilter>?, grants: List<CtxGrant>, open: (String) -> Unit) {
    when {
        filters == null -> Unit
        filters.isEmpty() -> KitQuiet("过滤器决定${CTX_TAG} 看到什么: 去掉某人的消息, 打码手机号, 换成别名。颁发令牌时选用, Agent 看不到规则。", icon = FILTER_ICON)
        else -> KitRowGroup {
            filters.forEachIndexed { i, f ->
                val used = grants.count { it.filter == f.id }
                KitRow(
                    f.name, "${f.rules.size} 条规则", divider = i > 0, open = false, onClick = { open(f.id) },
                    tags = if (used > 0) listOf(KitTag("$used 个令牌在用")) else emptyList(),
                )
            }
        }
    }
}
