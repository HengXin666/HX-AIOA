package com.hengxin.aioa.ui.hxoa

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hengxin.hxui.Aioa
import com.hengxin.hxui.FlatSwitch
import com.hengxin.hxui.HomeSection
import com.hengxin.hxui.HxButton
import com.hengxin.hxui.HxButtonSize
import com.hengxin.hxui.HxButtonVariant
import com.hengxin.hxui.KitCopy
import com.hengxin.hxui.KitError
import com.hengxin.hxui.KitLoading
import com.hengxin.hxui.KitNotice
import com.hengxin.hxui.KitQuiet
import com.hengxin.hxui.KitRow
import com.hengxin.hxui.KitRowGroup
import com.hengxin.hxui.KitTag
import com.hengxin.hxui.KitTone
import com.hengxin.hxui.MetaChevron
import com.hengxin.hxui.Text

// 云 Agent 对话页 "工作区" 浮层的画法 (#749 切片 2, 切点 ui.cloudagent.hxoa.grant, 对照 Web HxoaLink.tsx): 给这个账号接入的 Agent 勾选授权哪些逻辑工作区, 再把引导放进输入框;
// 无状态, 状态与网络在 App 的 cloudagent/CaHxoa.kt; :ui 截图测试也编这个文件, 截的就是真浮层 (#630)

// 文案同协议 plugin-hxoa-pick.ts HXOA_GRANT_TEXT
object HxoaGrantText {
    const val BUTTON = "工作区"
    fun title(agent: String) = "给 $agent 授权工作区"
    const val NO_GRANT_TITLE = "这个账号还没有接入"
    const val NO_GRANT = "先在群里点 + → 接入 Agent, 选这个账号接入一次, 再回来勾工作区。"
    const val EMPTY = "在线的机器上没有工作区"
    const val MAPPED = "经映射"
    fun pick(host: String, online: Boolean) = if (online) "连 $host" else "$host 离线"
    fun granted(name: String) = "已授权 $name"
    fun revoked(name: String) = "已收回 $name"
    const val ORDER_TITLE = "机器顺序"
    const val ORDER_JOIN = " > "
    const val ORDER_SUB = "同一仓库在几台上时连在线里最靠前的; 在 hxoa 页调整"
    const val GUIDE_TITLE = "发给 Agent 的引导"
    const val PUT = "放进输入框"
    // 群资料 Agent 管理弹层的补授段 (#1692 #1726, 同协议 HXOA_GRANT_TEXT.sectionTitle / sectionSub)
    const val SECTION_TITLE = "代码位置"
    const val SECTION_SUB = "给这个 Agent 补授你机器上的工作区, 不用重新接入; 它下一次 hxaioa workspaces 就能连上"
}
const val HXOA_LOAD_FAIL = "读不到工作区授权"
const val HXOA_LOAD_FIX = "确认各台机器的 hxoad 在运行, 再点重试"

/** 一台机器上的候选 (同协议 WsCandidate)。 */
data class HxoaCand(val conn: String, val host: String, val ws: String, val name: String, val path: String, val online: Boolean)
/** 一个逻辑工作区 (同协议 HxoaAgentWsItem): on = 直授了, mapped = 经映射已能用 (开关锁住)。 */
data class HxoaAgentWs(val key: String, val name: String, val pick: HxoaCand, val candidates: List<HxoaCand>, val on: Boolean, val mapped: Boolean)
/** 浮层读到的 (同协议 HxoaAgentWsRead): grants 空 = 这个账号还没接入过; order 是全局机器顺序的接入名 (这次没读到的已带 " 离线", 同协议 hxoaOrderLine)。 */
data class HxoaAgentWsRead(val grants: List<String>, val order: List<String>, val workspaces: List<HxoaAgentWs>, val guide: String)

/** 一项的候选写成一行 (同协议 hxoaCandLine): 本机 · 在线, VPS · 离线。 */
fun hxoaCandLine(cands: List<HxoaCand>) = cands.joinToString(", ") { "${it.host} · ${if (it.online) "在线" else "离线"}" }

/** 浮层此刻的样子: data 为 null 且 loadErr 空 = 在读; busy 是正在存的那项的远端键。 */
data class HxoaGrantView(val agent: String, val data: HxoaAgentWsRead? = null, val loadErr: String? = null, val busy: String = "")

/** 浮层内容 (Sheet 里那一列): 标题, 没接入时的提示, 逻辑工作区一列 (行尾开关, 经映射的锁住), 机器顺序 (点进 hxoa 页改), 引导与放进输入框。 */
@Composable
fun ColumnScope.HxoaGrantBody(
    v: HxoaGrantView,
    onRetry: () -> Unit = {},
    onToggle: (HxoaAgentWs, Boolean) -> Unit = { _, _ -> },
    onOrder: () -> Unit = {},
    onPrompt: (String) -> Unit = {},
    write: ((String) -> Unit)? = null,
) {
    val c = Aioa.colors
    Text(HxoaGrantText.title(v.agent), c.text, 17, weight = FontWeight.SemiBold)
    val d = v.data
    when {
        d == null && v.loadErr != null -> KitError("${v.loadErr}; $HXOA_LOAD_FIX", title = HXOA_LOAD_FAIL, onRetry = onRetry)
        d == null -> KitLoading(rows = 3)
        else -> {
            // 账号还没接入过 (没有外接令牌): 无从授权, 只给接入提示
            if (d.grants.isEmpty()) {
                KitNotice(HxoaGrantText.NO_GRANT, KitTone.Warning, title = HxoaGrantText.NO_GRANT_TITLE)
                return
            }
            if (d.workspaces.isEmpty()) KitQuiet(HxoaGrantText.EMPTY, icon = "folder")
            else KitRowGroup { d.workspaces.forEach { w -> WsRow(w, v.busy.isNotEmpty()) { on -> onToggle(w, on) } } }
            HomeSection(HxoaGrantText.ORDER_TITLE) {
                KitRow(d.order.joinToString(HxoaGrantText.ORDER_JOIN), HxoaGrantText.ORDER_SUB, subLines = 2, end = { MetaChevron() }, onClick = onOrder)
            }
            if (d.workspaces.any { it.on || it.mapped }) Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(HxoaGrantText.GUIDE_TITLE, c.textSecondary, 12)
                KitCopy(d.guide, field = true, multiline = true, write = write)
                HxButton(HxoaGrantText.PUT, { onPrompt(d.guide) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm)
            }
        }
    }
}

/** 一个逻辑工作区: 名字, 各台候选与在线; 授权了才写现在连哪台; 行尾开关 (整行点也切换, 同 list-row.md), 经映射的不给开关只标 "经映射" (改映射去设置)。 */
@Composable
private fun WsRow(w: HxoaAgentWs, disabled: Boolean, onToggle: (Boolean) -> Unit) {
    val granted = w.on || w.mapped
    val enabled = !disabled && !w.mapped
    KitRow(
        w.name, hxoaCandLine(w.candidates), subLines = 2,
        value = if (granted) HxoaGrantText.pick(w.pick.host, w.pick.online) else null, valueTone = if (w.pick.online) KitTone.Success else KitTone.Muted,
        tags = if (w.mapped) listOf(KitTag(HxoaGrantText.MAPPED, KitTone.Primary)) else emptyList(),
        onClick = if (enabled) ({ onToggle(!w.on) }) else null,
        end = if (w.mapped) null else ({ FlatSwitch(w.on, enabled = enabled) { onToggle(it) } }),
    )
}
