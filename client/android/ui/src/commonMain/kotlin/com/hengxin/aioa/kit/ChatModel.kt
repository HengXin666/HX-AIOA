// HX-UI: 无对应件。聊天页的数据形状与 Agent 状态机; 画法在 ChatBubble / ChatComposer / ChatThread。
package com.hengxin.aioa.kit

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.channels.Channel

enum class WhoKind { Me, Person, Agent }

/** 发言方。tint 是头像底色, 只用在头像上, 气泡不跟着变色; role 是名字旁的小标签 (群主, Agent)。 */
@Immutable
data class Who(val id: String, val name: String, val kind: WhoKind, val tint: Color, val icon: String? = null, val role: String? = null)

/**
 * 聊天动效档位, 用户在设置里选。弹性: 入场缩放与列表位移都用弹簧; 柔和 (默认): 只淡入和极小位移, 列表不做位移动画;
 * 关: 一切直接出现。任何档位下, 流式输出期间列表都不做位移动画 (否则上面的消息会被一路拽着走)。
 */
enum class ChatMotion { Spring, Soft, Off }

val LocalChatMotion = staticCompositionLocalOf { ChatMotion.Soft }

/**
 * 群聊消息行的排法 (#797, 同 Web core/appearance-model 的 CHAT_LOOKS, key 同值同序): Qq (默认, #803 主人要 QQ 那种左右布局, 有群聊氛围) 是琉璃气泡 (#417);
 * Multica 是可选的时间线 (头像 28 与 "名字 时间" 同一行, 正文不套气泡, 所有人靠左)。由外观 ([Appearance.chat]) 经 [AioaTheme] 下发, 皮肤可在外面再盖一层 [LocalChatLook] 改排法 (#578)。
 */
enum class ChatLook(val key: String, val label: String) {
    Qq("qq", "QQ"),
    Multica("multica", "Multica");

    companion object {
        val DEFAULT = Qq

        /** 存下的 key 认不出或没有时按默认。 */
        fun of(key: String?): ChatLook = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

val LocalChatLook = staticCompositionLocalOf { ChatLook.DEFAULT }

/** 我方消息的投递状态; 只有失败会在每条上挂, 其余只挂在我方最后一条下面。 */
enum class SendState { Sending, Sent, Failed }

@Immutable
data class ChatMsg(
    val id: String,
    val who: Who,
    val text: String,
    val time: String,
    val replyTo: String? = null,
    val state: SendState = SendState.Sent,
    // Agent 正在往这条里流式写字
    val streaming: Boolean = false,
    // replyTo 指的那条不在列表里 (还没翻到) 时, 引用行按它画; 点了交给 ChatRoomHandler.onQuote 去翻
    val quote: ChatQuote? = null,
    // 这条上方的分隔行: null = 按 time 隔 5 分钟自动出; "" = 不画; 其余照写 (插件跨天时给 "昨天 20:15")
    val divider: String? = null,
    // 系统提示行 ("某某撤回了一条消息"): 居中小字, 不画气泡, 不能长按
    val notice: Boolean = false,
    // 自带外框的卡片消息 (派活进度卡): 不画气泡底, 阴影与内边距, 卡片直接占气泡的位置
    val bare: Boolean = false,
    // 回合卡 (#687): 同 bare 不画气泡, 且自成一张 (前后都重新画头像与名字), 引用由卡画在卡顶 (LocalChatQuote)
    val card: Boolean = false,
    // 消息 mentions 对应的名字 (#661): 这些 "@名字" 整段高亮, 含带空格的名字; 空时按空白切
    val at: List<String> = emptyList(),
)

/** 引用兜底: 被回复的那条没加载时显示的名字与摘要。 */
@Immutable
data class ChatQuote(val name: String, val text: String)

/** 对方 (人) 当前在做什么: 标题栏副标题与线程底部的小泡都读它。 */
enum class PeerActivity { Away, Viewing, Typing }

/**
 * Agent 的状态。合法的切换见 [AGENT_FLOW]; 不合法的帧直接丢掉 (例如完成之后又来一个读文件),
 * 免得乱序的服务端帧把胶囊来回翻。
 */
sealed interface AgentPhase {
    data object Idle : AgentPhase
    data object Viewing : AgentPhase
    data object Thinking : AgentPhase
    data class Reading(val target: String) : AgentPhase
    data class Tool(val name: String) : AgentPhase
    data object Writing : AgentPhase
    data object Done : AgentPhase
    data class Failed(val reason: String) : AgentPhase
}

private val AgentPhase.kind: String get() = this::class.simpleName.orEmpty()

private val AGENT_FLOW: Map<String, Set<String>> = mapOf(
    "Idle" to setOf("Viewing", "Thinking"),
    "Viewing" to setOf("Thinking", "Idle"),
    "Thinking" to setOf("Reading", "Tool", "Writing"),
    "Reading" to setOf("Reading", "Tool", "Thinking", "Writing"),
    "Tool" to setOf("Tool", "Reading", "Thinking", "Writing"),
    "Writing" to setOf("Tool", "Reading", "Done"),
    "Done" to setOf("Idle", "Viewing", "Thinking"),
    "Failed" to setOf("Thinking", "Idle"),
)

fun agentCanGo(from: AgentPhase, to: AgentPhase): Boolean =
    to is AgentPhase.Failed || to is AgentPhase.Idle || to.kind in AGENT_FLOW[from.kind].orEmpty()

/** 按帧时钟等 ms 毫秒 (截图按虚拟时间推进时也准)。 */
suspend fun frameDelay(ms: Long) {
    val start = withFrameMillis { it }
    while (withFrameMillis { it } - start < ms) Unit
}

/** 每个状态至少停留这么久, 更快来的合并成最后一个 (motion.md 3.7)。 */
const val AGENT_DWELL_MS = 400L

/**
 * Agent 状态机: post 收帧, [run] 在界面协程里按帧时钟出队。
 * 帧时钟而不是 delay: 截图与测试按虚拟时间推进时, 停留时长也跟着走。
 * 出错与回到空闲不排队, 立即生效并清掉积压。
 */
@Stable
class AgentStatus(initial: AgentPhase = AgentPhase.Idle) {
    var phase by mutableStateOf(initial)
        private set

    /** 合并显示的读文件个数 ("读取 5 个文件"); 不是读文件时为 1。 */
    var batch by mutableIntStateOf(1)
        private set

    private val inbox = Channel<AgentPhase>(Channel.UNLIMITED)
    private var since = 0L

    fun post(next: AgentPhase) {
        if (next is AgentPhase.Failed || next is AgentPhase.Idle) {
            while (inbox.tryReceive().isSuccess) Unit
            if (agentCanGo(phase, next)) { phase = next; batch = 1 }
        } else inbox.trySend(next)
    }

    suspend fun run() {
        since = withFrameMillis { it }
        while (true) {
            var next = inbox.receive()
            var now = withFrameMillis { it }
            while (now - since < AGENT_DWELL_MS) now = withFrameMillis { it }
            var reads = if (next is AgentPhase.Reading) 1 else 0
            while (true) {
                val more = inbox.tryReceive().getOrNull() ?: break
                next = more
                reads = if (more is AgentPhase.Reading) reads + 1 else 0
            }
            if (!agentCanGo(phase, next)) continue
            // 连着几轮都在读文件: 个数接着累加, 胶囊一直说 "读取 N 个文件"
            batch = if (phase is AgentPhase.Reading && next is AgentPhase.Reading) batch + reads else reads.coerceAtLeast(1)
            phase = next
            since = now
        }
    }
}
