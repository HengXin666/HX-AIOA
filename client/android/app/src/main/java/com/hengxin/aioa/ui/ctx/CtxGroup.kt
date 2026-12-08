package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.Face
import com.hengxin.aioa.kit.KitAvatar
import com.hengxin.aioa.kit.brandOf
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.CtxChatBot
import com.hengxin.aioa.ui.groupinfo.GiSection

private val FACE = 40.dp

/**
 * 群资料的本地 Agent 段 (同 Web CtxBots + MyLocalAgent, #399 #410): 第一行 "我的本地 Agent" 说明 (接入只在群成员的 +, #534), 下面列本群在读的;
 * 群主关了读取只写说明。key 变了 (群资料更新, 接入回来) 重拉。
 */
@Composable
fun CtxGroupSection(group: String, off: Boolean, key: Any?) {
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
            lead = { GlassGlyph(CTX_ICON) },
        )
        list.forEach { b ->
            MetaRow(b.name, "${b.kind.family.label} · ${AgentKinds.issuedBy(b.issuer.name)}", status = if (b.canMention) "可 @" else "只读", lead = { KitAvatar(b.id, FACE, Face.Agent(brandOf(b.name, b.id))) })
        }
    }
}
