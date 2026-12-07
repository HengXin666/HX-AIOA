package com.hengxin.aioa.ui.ctx

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.kit.CheckItem
import com.hengxin.aioa.kit.FlatSwitch
import com.hengxin.aioa.kit.GlassGlyph
import com.hengxin.aioa.kit.KitBlock
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.MenuRow
import com.hengxin.aioa.kit.MetaRow
import com.hengxin.aioa.proto.CtxInstance
import com.hengxin.aioa.proto.CtxKeys
import com.hengxin.aioa.ui.chat.ROLE_OWNER
import kotlinx.coroutines.launch

/** 实例设置只有主人 (母号) 读得到; 子号不显示, 颁发提示按服务端默认。 */
@Composable
fun rememberCtxOwner(): Boolean {
    val context = LocalContext.current
    return remember { Auth.load(context)?.role == ROLE_OWNER }
}

/** 主人才拉实例设置; 子号或没拉到时是 null。 */
@Composable
fun rememberCtxInstance(api: CtxApi, owner: Boolean): CtxInstance? =
    produceState<CtxInstance?>(null, owner) { if (owner) value = api.instance().getOrNull() }.value

/** 我 → 外接令牌 底部 (同 Web CtxPage 的 "本地 Agent 名字"): 名字前缀开关与新令牌默认有效期; 先改本地, 失败退回。 */
@Composable
fun CtxInstanceBlock(api: CtxApi, loaded: CtxInstance, onChange: (CtxInstance) -> Unit) {
    val scope = rememberCoroutineScope()
    var inst by remember(loaded) { mutableStateOf(loaded) }
    var err by remember { mutableStateOf<String?>(null) }
    fun save(next: CtxInstance, key: String, value: Any) {
        val prev = inst
        inst = next
        scope.launch {
            api.patchInstance(key, value).onSuccess { err = null; onChange(next) }.onFailure { err = it.message; inst = prev }
        }
    }
    err?.let { KitNotice(it, KitTone.Danger, title = "没有保存") }
    KitBlock("实例设置", icon = "sliders-horizontal") {
        val prefix: (Boolean) -> Unit = { save(inst.copy(prefix = it), CtxKeys.SETTING_ISSUER_PREFIX, it) }
        MetaRow(
            "本地 Agent 名字带颁发者前缀", "开: \"小明的助手\"; 关: 只显示 \"助手\", 别人更难看出是谁的 Agent; 已发出的消息保留原名", metaLines = 3,
            lead = { GlassGlyph("user") }, end = { FlatSwitch(inst.prefix, onChange = prefix) }, onClick = { prefix(!inst.prefix) },
        )
        MenuRow("新令牌默认有效期", CtxInstance.ttlLabel(inst.ttlDays), meta = "颁发时不填有效期就用它; 已颁发的令牌到期时间不变", lead = { GlassGlyph("clock") }) { close ->
            inst.ttlChoices().forEach { d ->
                CheckItem(CtxInstance.ttlLabel(d), d == inst.ttlDays, { close(); if (d != inst.ttlDays) save(inst.copy(ttlDays = d), CtxKeys.SETTING_TTL, d) })
            }
        }
    }
}
