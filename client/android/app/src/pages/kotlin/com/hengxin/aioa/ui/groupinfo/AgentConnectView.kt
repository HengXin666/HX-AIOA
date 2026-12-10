package com.hengxin.aioa.ui.groupinfo

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.kit.AgentBrand
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.BrandAvatar
import com.hengxin.aioa.kit.Field
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitChips
import com.hengxin.aioa.kit.KitCopy
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitSegment
import com.hengxin.aioa.kit.KitTab
import com.hengxin.aioa.kit.KitTabs
import com.hengxin.aioa.kit.KitText
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.proto.AgentFamily
import com.hengxin.aioa.proto.AgentKind
import com.hengxin.aioa.proto.AgentKinds
import com.hengxin.aioa.proto.AgentProduct
import com.hengxin.aioa.proto.CloudMode
import com.hengxin.aioa.proto.CloudProduct
import com.hengxin.aioa.proto.CtxProduct
import com.hengxin.aioa.proto.products

// 接入 Agent 页的画法 (#534 #571 #572): App 的 AgentConnectPage 管状态与颁发, 这里只按 ConnectView 排版; :ui 的截图测试也编这个文件, 截的就是真页面
// 同 Web connect-model: 两个 tab 都先点用的是哪个产品; 只教 Agent 怎么接进群, 要它做什么由群里的人 @ 它说; 只有定时巡群写每轮任务
private const val PRODUCT_PICK = "你用的是哪个"
private const val USER_NOTE = "接入后在群里 @ 它下指令"
private const val POLL_TASK = "每轮做什么"
private const val POLL_HINT = "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声"
private const val DONE_TITLE = "接入成功"
private val TAG_ICON = 18.dp
private val FAMILY_TABS = listOf(AgentFamily.CLOUD, AgentFamily.LOCAL).map { KitTab(it.wire, it.label) }

// 产品与品牌标不同名的 (同 Web BRAND_OF): DSH 用 DeepSeek 的标, ChatGPT 用 OpenAI 的标 (同 Codex), Meta Muse 与 Muse Code 用 Meta 的标
private val BRAND_OF: Map<AgentProduct, AgentBrand> = mapOf(CtxProduct.DSH to AgentBrand.DEEPSEEK, CtxProduct.MUSE to AgentBrand.META, CloudProduct.CHATGPT to AgentBrand.CODEX, CloudProduct.MUSE to AgentBrand.META)

/** tag 上的品牌图标; 兜底的 其他 没有 (画终端图标)。 */
fun productBrand(p: AgentProduct): AgentBrand? = BRAND_OF[p] ?: AgentBrand.entries.firstOrNull { it.name.equals(p.wire, ignoreCase = true) }

/** 页面此刻的样子: product 是当前 tab 点的产品, line 是生成好的那句话, busy 是正在生成, joined 非空时是 "<名字> 已接入"。 */
data class ConnectView(
    val family: AgentFamily = AgentFamily.CLOUD,
    val mode: CloudMode = CloudMode.USER,
    val canPoll: Boolean = true,
    val product: AgentProduct? = null,
    val task: String = "",
    val line: String? = null,
    val busy: Boolean = false,
    val copied: Boolean = false,
    val err: String? = null,
    val joined: String = "",
) {
    val kind: AgentKind get() = if (family == AgentFamily.LOCAL) AgentKind.LOCAL else AgentKind.cloud(if (canPoll) mode else CloudMode.USER)
}

/**
 * 接入 Agent (主人: "本地 Agent 只需要进行接入, 不需要说什么让他做什么"): 顶部 云 Agent | 本地 Agent; 两边都先点用的是哪个,
 * 本地与用户触发点了就给那句话, 定时巡群写了每轮任务才有 生成一句话; 只有右上的关闭。write: 写剪贴板 (App 标成敏感内容), 不给用 kit 默认。
 */
@Composable
fun AgentConnectView(
    v: ConnectView,
    onFamily: (AgentFamily) -> Unit = {},
    onMode: (CloudMode) -> Unit = {},
    onPick: (AgentProduct) -> Unit = {},
    onTask: (String) -> Unit = {},
    onMake: () -> Unit = {},
    onCopied: () -> Unit = {},
    onClose: () -> Unit = {},
    write: ((String) -> Unit)? = null,
    copyModifier: Modifier = Modifier,
) {
    val c = Aioa.colors
    KitPage(if (v.joined.isEmpty()) AgentKinds.CONNECT else DONE_TITLE, actions = { HxButton(onClick = onClose, variant = HxButtonVariant.Ghost, icon = "x") }) {
        if (v.joined.isNotEmpty()) {
            Column(Modifier.fillMaxWidth().padding(vertical = 40.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Icon("circle-check", c.success, 48.dp)
                Text("${v.joined} 已接入", c.text, 16)
            }
            KitActions(listOf(KitButton("完成", KitTone.Primary) { done -> onClose(); done() }))
            return@KitPage
        }
        val line: @Composable () -> Unit = {
            when {
                v.line != null -> KitCopy(v.line, copyModifier, field = true, multiline = true, label = "复制", write = write, onCopied = onCopied)
                v.busy -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spinner()
                    Text("正在生成", c.textSecondary, 13)
                }
            }
            v.err?.let { KitNotice(it, KitTone.Danger) }
            if (v.copied) Row(Modifier.fillMaxWidth().padding(vertical = 24.dp), horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally), verticalAlignment = Alignment.CenterVertically) {
                Spinner()
                Text("正在等待接入", c.textSecondary, 14)
            }
        }
        KitTabs(FAMILY_TABS, v.family.wire, { id -> onFamily(AgentFamily.entries.first { it.wire == id }) }) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                val pick: @Composable () -> Unit = {
                    KitText(PRODUCT_PICK, color = c.textSecondary)
                    KitChips(
                        v.family.products, { it == v.product }, { it.title }, onPick, wrap = true,
                        icon = { if (productBrand(it) == null) "square-terminal" else null },
                        lead = { p -> productBrand(p)?.let { b -> @Composable { BrandAvatar(b, TAG_ICON) } } },
                    )
                }
                val kind = v.kind
                if (v.family == AgentFamily.CLOUD) {
                    if (v.canPoll) KitSegment(CloudMode.entries, v.mode, { it.tab }, onMode)
                    KitText(kind.line, color = c.textSecondary)
                    pick()
                    if (v.product != null && kind == AgentKind.CLOUD_POLL) {
                        Field(v.task, onTask, Modifier.fillMaxWidth(), label = POLL_TASK, placeholder = POLL_HINT, singleLine = false, minLines = 3, maxLines = 6, enabled = !v.copied && !v.busy)
                        if (v.line == null && !v.busy) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                            HxButton("生成一句话", onClick = onMake, enabled = v.task.isNotBlank())
                        }
                        line()
                    } else if (v.product != null) {
                        line()
                        Text(USER_NOTE, c.textSecondary, 12)
                    }
                } else {
                    pick()
                    if (v.product != null) line()
                }
            }
        }
    }
}
