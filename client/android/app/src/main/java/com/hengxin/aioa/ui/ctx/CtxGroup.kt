package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxGrantIssued
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.groupinfo.GiSection

private val FACE = 40.dp

/**
 * 群资料的本地 Agent 段 (同 Web CtxBots + MyLocalAgent, #399 #410): 第一行 "我的本地 Agent" 一键颁发 (范围预填本群), 下面列本群在读的;
 * 群主关了读取只写说明。key 变了 (群资料更新, 颁发回来) 重拉。
 */
@Composable
fun CtxGroupSection(group: String, off: Boolean, key: Any?, onIssue: () -> Unit) {
    val context = LocalContext.current
    val bots by produceState<List<CtxChatBot>?>(null, group, off, key) {
        value = if (off) emptyList() else CtxApi(context.applicationContext).bots(group).getOrNull()
    }
    if (off) {
        GiSection(CTX_TAG) { MetaRow("群主关了$CTX_TAG 读取", "${CTX_TAG} 看不到这个群", lead = { GlassGlyph(CTX_ICON) }) }
        return
    }
    val list = bots.orEmpty()
    GiSection(CTX_TAG, count = list.size) {
        MetaRow(
            AgentKinds.MY_LOCAL, AgentKinds.myLine(list.map { it.name to it.issuer.id }, Me.uid), metaLines = 2,
            lead = { GlassGlyph(CTX_ICON) }, onClick = onIssue,
            end = { HxButton(TEXT_ISSUE, onIssue, variant = HxButtonVariant.Secondary, size = HxButtonSize.Sm, icon = "plus") },
        )
        list.forEach { b ->
            MetaRow(b.name, AgentKinds.issuedBy(b.issuer.name), status = if (b.canMention) "可 @" else "只读", lead = { KitAvatar(b.id, FACE, Face.Agent(brandOf(b.name, b.id))) })
        }
    }
}

/** 群资料里的颁发页: 过滤器与实例默认有效期在这里取, 范围预填本群; 颁发后刷新 "我" 页的令牌计数。 */
@Composable
fun CtxIssueForRoom(chat: ChatModel, group: String, onIssued: (CtxGrantIssued) -> Unit, onBack: () -> Unit) {
    val context = LocalContext.current
    val api = remember { CtxApi(context.applicationContext) }
    val filters by produceState<List<CtxFilter>?>(null) { value = api.filters().getOrNull() }
    val inst = rememberCtxInstance(api, rememberCtxOwner())
    val options = rememberScopeOptions(chat)
    CtxIssuePage(api, options, filters, { issued ->
        onIssued(issued)
        CtxGrants.mine?.let { CtxGrants.set(it + issued.grant) }
    }, room = group, ttlDefault = inst?.ttlDays, onBack = onBack)
}
