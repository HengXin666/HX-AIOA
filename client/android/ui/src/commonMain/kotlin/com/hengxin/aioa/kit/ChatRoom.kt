// HX-UI: 无对应件。整页聊天: 插件只给数据 (ChatRoomState) 和动作 (ChatRoomHandler), 界面 (标题栏, 线程, 菜单, 输入栏, 驻留 Agent) 全由这里画。
package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

// 离最早一条还剩几项时要上一页
private const val PREFETCH = 15

/**
 * 一个会话的全部状态。插件 (群聊, 云 Agent, 邮件助手...) 持有它, 往里追加 / 更新消息、推 Agent 阶段;
 * 界面读它。消息按时间正序。draft / replyTo / menuFor / dockPick 一般由界面自己改, 公开是为了插件能预填草稿或演示脚本能驱动。
 */
@Stable
class ChatRoomState(val me: Who, private val clock: () -> String = { "" }) {
    val messages = mutableStateListOf<ChatMsg>()
    /** 消息 id -> 这条 Agent 回复的阶段; 用 [agent] 取, 没有就建。 */
    val status = mutableStateMapOf<String, AgentStatus>()
    var typing by mutableStateOf<Who?>(null)
    var docked by mutableStateOf<List<DockedAgent>>(emptyList())
    /** 标题栏副标题, live = 用强调色 (有人在输入 / Agent 在干活)。 */
    var subtitle by mutableStateOf("")
    var live by mutableStateOf(false)
    var draft by mutableStateOf("")
    var replyTo by mutableStateOf<ChatMsg?>(null)
    var menuFor by mutableStateOf<String?>(null)
    var dockPick by mutableStateOf<String?>(null)
    var flash by mutableStateOf<Pair<String, Int>?>(null)
    /** 有回复在跑: 输入框空着时发送钮换成停止钮 ([ChatRoomHandler.onStop])。 */
    var running by mutableStateOf(false)
    /** 输入框占位文字, 插件按情境改 ("运行中, 发送会插话")。 */
    var hint by mutableStateOf("发消息")
    /** 气泡里写发言人名字; 单聊设 false (只有两个人, 不用认)。 */
    var names by mutableStateOf(true)
    /** + 号托盘是否展开 ([ChatRoomHandler.extras])。 */
    var extrasOpen by mutableStateOf(false)
    /** 多选: null = 不在多选; 否则是勾上的消息 id。多选中点一条是勾选, 输入栏一般换成操作条 (ChatRoom 的 bottom)。 */
    var picked by mutableStateOf<Set<String>?>(null)
    /** 标题栏返回钮旁的计数 (别的会话的未读)。 */
    var badge by mutableIntStateOf(0)
    /** 输入坞的芯片 (写给谁, 引用几条) 与芯片下的一行说明 (布局 v2 S08)。 */
    var chips by mutableStateOf<List<ComposerChip>>(emptyList())
    var chipNote by mutableStateOf("")
    /** 输入框里的 @ 实体 (#661): 这些 "@名字" 整段垫底色, 看起来是一个整体; 整段删由 App 按草稿变化处理。 */
    var marks by mutableStateOf<List<String>>(emptyList())
    /** 打开时第一条未读 (#399): 它上方画 "以下为新消息"。 */
    var unreadLine by mutableStateOf<String?>(null)
    /** 右上 "n 条未读"; null 不画。分隔线已在列表里时点了直接跳, 否则交给 [ChatRoomHandler.onUnreadAbove]; 跳过去或分隔线进了屏幕后界面清掉。 */
    var unreadAbove by mutableStateOf<String?>(null)
    /** 线程的滚动位置跟着会话状态走 (#1088): 页面暂时离开 (进议题, 群设置) 再回来, 同一个 state 还停在原处, 不回到底部。 */
    val list = LazyListState()
    // 右下 "n 条新消息" 的数, 与已经处理过的最新一条 (回来时不再当成新到的)
    internal var unread by mutableIntStateOf(0)
    internal var newest: String? = null
    // 最后一次在底部时看到的最新一条 (同 Web useUnreadJump 的 seen, #530): "n 条新消息" 只数它之后别人发的
    internal var seen: String? = null
    internal var landing by mutableStateOf<String?>(null)
    /** 上屏即读开关 (#530): 插件把打开时停在哪定下来之前置 false, 免得第一帧贴底就把没看的都报成已读。 */
    var reads by mutableStateOf(true)
    internal var target by mutableStateOf<String?>(null)
    internal val fresh = mutableStateListOf<String>()
    private var seq = 0

    /** 追加一条; animate = 播入场 (实时到达的), 历史加载传 false。 */
    fun append(m: ChatMsg, animate: Boolean = true) { messages += m; if (animate) fresh += m.id }
    fun prepend(history: List<ChatMsg>) { messages.addAll(0, history) }
    fun update(id: String, f: (ChatMsg) -> ChatMsg) { val i = messages.indexOfFirst { it.id == id }; if (i >= 0) messages[i] = f(messages[i]) }
    fun remove(id: String) { messages.removeAll { it.id == id }; status.remove(id) }
    fun agent(id: String): AgentStatus = status.getOrPut(id) { AgentStatus() }
    fun toast(text: String?) { text?.let { kitToast(it) } }
    /** 滚到这条并闪一下 (点引用, 从别处定位过来); 这条要已在 messages 里。 */
    fun focus(id: String) { target = id }
    /** 滚到这条上方的分隔线, 停在线程顶部 (不闪); 这条及之后别人发的都算新消息。 */
    fun land(id: String) { landing = id }
    fun pick(id: String) { picked = picked?.let { if (id in it) it - id else it + id } }

    /** 流式写入: 直接给全文 (插件自己累积), 界面按段落重排, 见 [StreamText]。 */
    fun stream(id: String, text: String, done: Boolean = false) = update(id) { it.copy(text = text, streaming = !done) }

    internal fun outgoing(text: String): ChatMsg =
        ChatMsg("local-${seq++}", me, text, clock(), replyTo = replyTo?.id, state = SendState.Sending)
}

/** 插件对界面动作的回应。send 与 avatar 必须实现。 */
interface ChatRoomHandler {
    /** 发出一条 (界面已先以 "发送中" 插入); 返回是否成功, 失败会挂重发标记。 */
    suspend fun send(msg: ChatMsg): Boolean
    /** 长按菜单里在 复制 / 回复 之后追加的项 (转发, 收藏, 撤回, 删除...)。 */
    fun actions(msg: ChatMsg): List<ChatAction> = emptyList()
    /** 长按菜单顶上的一排 (群聊是快捷表情, #999); close 收起菜单; null 不画。 */
    fun menuTop(msg: ChatMsg, close: () -> Unit): (@Composable () -> Unit)? = null
    /** 这条能不能长按出菜单与多选勾选 (#22166: 还没落定成消息的进行中回合卡不能); 默认都能。 */
    fun actionable(msg: ChatMsg): Boolean = true
    fun onAvatar(who: Who) {}
    fun onBack() {}
    fun onMore() {}
    /** 点标题 (会话资料)。 */
    fun onTitle() {}
    /** 输入坞的 @ 键; null 时不画 (单聊)。 */
    val onMention: (() -> Unit)? get() = null
    /** 停止正在跑的回复; 停止钮只在 [ChatRoomState.running] 且输入框空时出现。 */
    fun onStop() {}
    /** 点 + 展开的一排入口 (附件, 新建, 切换会话...); 空列表时 + 号不展开。组合时读, 可以随状态变。 */
    fun extras(): List<ChatAction> = emptyList()
    /** 某条的自定义正文 (工具卡片, Markdown, 附件...); null 用默认文字 (流式输出也走默认)。fg 是气泡前景色。 */
    fun content(msg: ChatMsg): (@Composable (fg: Color) -> Unit)? = null
    /** 某条气泡下面的一行 (自己发的 @ 的投递状态, #661); null 不画。 */
    fun after(msg: ChatMsg): (@Composable () -> Unit)? = null
    /** 某条上方的一行 (同一 Agent 更早回合收起的那一行, #827); null 不画。 */
    fun before(msg: ChatMsg): (@Composable () -> Unit)? = null
    /** 系统提示行点了做什么 (#2595 议题线程折叠行); null 不可点。 */
    fun onNotice(msg: ChatMsg): (() -> Unit)? = null
    /** 这条挂在桥接线程里 (#861, 切点 ui.chat.message.fold-into-card): 缩进并画从根引下来的竖线, 与群流分开。 */
    fun inThread(msg: ChatMsg): Boolean = false
    /** 同一个根下前面已有别的 Agent 的一串时, 这串第一条为真: 上方留空, 竖线断开 (#867 评审 r3)。 */
    fun threadGap(msg: ChatMsg): Boolean = false
    /** 云 Agent 回合卡移到近处时原位与卡之间的那几条 (#29821, 协议 turnLayout 的 link): 左侧串一条虚线。 */
    fun turnLink(msg: ChatMsg): Boolean = false
    /** 翻到最早几条附近 (该翻上一页了); 会连着调多次, 插件自己去重。翻到的历史用 prepend 放进来。 */
    fun onReachTop() {}
    /** 点的引用不在列表里 ([ChatMsg.quote] 兜底画的): 插件去翻页, 找到后调 [ChatRoomState.focus]。 */
    fun onQuote(id: String) {}
    /** 点右上 "n 条未读" 而分隔线那条还不在列表里: 插件往前翻页, 翻到后调 [ChatRoomState.land]。 */
    fun onUnreadAbove() {}
    /** 上屏即读 (#530, 协议 readAfterView): 看得见的最新一条变了就报 (贴底时是最后一条, 往上翻时是露出来的最新一条); 插件推进已读并合并上报。 */
    fun onSeen(id: String) {}
    /** 长按头像 (群聊里插入 "@名字", 切点 ui.chat.avatar.long); null 时头像不认长按。 */
    val onAvatarLong: ((Who) -> Unit)? get() = null
    /** 左滑一条 (#689, 切点 ui.chat.message.swipe, 群聊是引用并 @); null 时不能滑。 */
    val onSwipe: ((ChatMsg) -> Unit)? get() = null
    /** 某人的头像画法, 必须给 (#469): 人按 uid 取账号头像 (自己也是), 不给就只能画人形。size 是头像边长。 */
    fun avatar(who: Who): @Composable (size: Dp) -> Unit
}

/**
 * 整页聊天。title / count 是标题栏的群名与人数。复制与回复是内置的; 其余菜单项由 handler 给。
 * 插件接入只要: 建一个 ChatRoomState, 实现 send, 把收到的消息 append / stream 进去。
 * banner: 标题栏下的常驻条 (会话切换, 告警); empty: 没有消息时线程区中间画什么 (加载中, 出错重试)。
 * composerTop: 输入栏正上方 (@ 候选); bottom: 非 null 时换掉输入栏 (多选操作条, 只读提示, 传 {} 即不要输入栏);
 * body: 非 null 时换掉线程区 (同一会话的另一种看法: 待办看板, 邮件列表); header = false 时不画标题栏 (嵌在别的页里, 页头由外面画)。
 */
@Composable
fun ChatRoom(
    state: ChatRoomState,
    handler: ChatRoomHandler,
    title: String,
    count: Int = 0,
    modifier: Modifier = Modifier,
    banner: @Composable ColumnScope.() -> Unit = {},
    empty: @Composable BoxScope.() -> Unit = {},
    composerTop: @Composable ColumnScope.() -> Unit = {},
    bottom: (@Composable () -> Unit)? = null,
    header: Boolean = true,
    body: (@Composable BoxScope.() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
    subLead: (@Composable () -> Unit)? = null,
) {
    val list = state.list
    val scope = rememberCoroutineScope()
    val top by rememberUpdatedState(handler)
    // 翻历史: 看到最早几条之一就要上一页
    val nearTop by remember(list) { derivedStateOf { list.layoutInfo.totalItemsCount > 0 && (list.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0) >= list.layoutInfo.totalItemsCount - PREFETCH } }
    LaunchedEffect(nearTop) { if (nearTop) top.onReachTop() }
    val atBottom by remember(list) { derivedStateOf { list.firstVisibleItemIndex <= 1 } }
    val newest = state.messages.lastOrNull()
    // 新消息: 停在底部就跟上去; 往上翻着看时只记数, 回到底部钮变成 "N 条新消息"; 离开再回来时最新一条没变就不动
    LaunchedEffect(state, newest?.id) {
        if (newest == null || newest.id == state.newest) return@LaunchedEffect
        state.newest = newest.id
        if (atBottom || newest.who.isMe) { state.seen = newest.id; list.animateScrollToItem(0) }
        else state.unread = freshAfter(state.messages, state.seen)
    }
    LaunchedEffect(atBottom) { if (atBottom) { state.unread = 0; state.seen = state.messages.lastOrNull()?.id } }
    LaunchedEffect(state.landing) {
        val id = state.landing ?: return@LaunchedEffect
        if (landOn(list, state.messages, id)) {
            // 停在未读时下面没看过的都算新消息: 看到的是分隔线上面那条
            state.seen = state.messages.getOrNull(state.messages.indexOfFirst { it.id == id } - 1)?.id
            state.unread = freshAfter(state.messages, state.seen)
            state.unreadAbove = null
        }
        // 做完再清: 先清会换掉这个 effect 的键, 把还在等布局的它取消掉
        state.landing = null
    }
    // 上屏即读 (#530): 定位完 (reads, 没有在途的 landing) 才报; 换成别的看法 (body) 时线程不在屏上, 由插件自己算
    val whole = body != null
    val onScreen by remember(state, list, whole) {
        derivedStateOf {
            when {
                whole || !state.reads || state.landing != null -> null
                atBottom -> state.messages.lastOrNull()?.id
                else -> list.layoutInfo.visibleItemsInfo.firstNotNullOfOrNull { i -> (i.key as? String)?.takeIf { k -> state.messages.any { it.id == k } } }
            }
        }
    }
    LaunchedEffect(onScreen) { onScreen?.let(top::onSeen) }
    // 自己翻到了分隔线: 右上的 "n 条未读" 不再需要
    val lineSeen by remember(state) { derivedStateOf { state.unreadLine?.let { id -> list.layoutInfo.visibleItemsInfo.any { it.key == id } } == true } }
    LaunchedEffect(lineSeen) { if (lineSeen) state.unreadAbove = null }
    LaunchedEffect(state.target) {
        val id = state.target ?: return@LaunchedEffect
        state.target = null
        val i = state.messages.indexOfFirst { it.id == id }
        if (i < 0) return@LaunchedEffect
        list.animateScrollToItem(state.messages.size - 1 - i)
        state.flash = id to ((state.flash?.second ?: 0) + 1)
    }
    val copy = rememberKitCopy()
    state.status.values.forEach { s -> key(s) { LaunchedEffect(s) { s.run() } } }

    fun deliver(m: ChatMsg) {
        scope.launch {
            val ok = runCatching { handler.send(m) }.getOrDefault(false)
            state.update(m.id) { it.copy(state = if (ok) SendState.Sent else SendState.Failed) }
        }
    }
    fun send() {
        val t = state.draft.trim()
        if (t.isEmpty()) return
        val m = state.outgoing(t)
        state.append(m); state.draft = ""; state.replyTo = null
        deliver(m)
    }

    var selecting by remember { mutableStateOf<ChatMsg?>(null) }
    // 有壁纸时壁纸就是底 (琉璃: 每一层都是压在壁纸上的玻璃), 不再铺聊天底色
    Box(modifier.fillMaxSize().then(if (LocalWallpaper.current == null) Modifier.chatBackdrop() else Modifier)) {
        Column(Modifier.fillMaxSize()) {
            if (header) ChatHeader(title, count, state.subtitle, state.live, onBack = handler::onBack, onMore = handler::onMore, badge = state.badge, back = if (state.picked != null) "x" else "chevron-left", onTitle = handler::onTitle, subLead = subLead, actions = actions)
            banner()
            if (body != null) Box(Modifier.weight(1f)) { body() }
            else Box(Modifier.weight(1f)) {
                ChatThread(
                    state.messages, list,
                    fresh = state.fresh.toSet(), typing = state.typing, agents = state.status, flash = state.flash,
                    contentPadding = PaddingValues(top = 8.dp, bottom = 12.dp),
                    menuFor = state.menuFor, onMenu = { id -> state.menuFor = id?.takeIf { i -> state.messages.firstOrNull { it.id == i }?.let(handler::actionable) != false } },
                    actions = { m ->
                        // 两端同一张表 (#530): 回复, 复制 在最前, 接着是会话给的 (转发, 收藏, 多选, 撤回, 删除, 更多里的); 选择文本是安卓自己的, 收进更多
                        listOf(
                            ChatAction("message-square-reply", "回复") { state.replyTo = m },
                            ChatAction("copy", "复制") { copy(m.text) },
                        ) + handler.actions(m) + ChatAction("file-text", "选择文本", more = true) { selecting = m }
                    },
                    menuTop = handler::menuTop,
                    onQuote = { q -> if (state.messages.any { it.id == q.id }) state.focus(q.id) else handler.onQuote(q.id) },
                    onAvatar = handler::onAvatar,
                    onRetry = { m -> state.update(m.id) { it.copy(state = SendState.Sending) }; deliver(m) },
                    content = handler::content,
                    after = handler::after,
                    before = handler::before,
                    onNotice = handler::onNotice,
                    inThread = handler::inThread,
                    threadGap = handler::threadGap,
                    turnLink = handler::turnLink,
                    picked = state.picked,
                    onPick = { if (handler.actionable(it)) state.pick(it.id) },
                    onAvatarLong = handler.onAvatarLong,
                    onSwipe = handler.onSwipe,
                    avatar = handler::avatar,
                    me = state.me.name,
                    names = state.names,
                    unreadLine = state.unreadLine,
                )
                // 画在线程之上: 空状态里的按钮 (重试) 要能点到
                if (state.messages.isEmpty()) empty()
                JumpToBottom(list, state.unread, 12.dp)
                JumpToUnread(state.unreadAbove, 12.dp) {
                    state.unreadLine?.takeIf { id -> state.messages.any { it.id == id } }?.let(state::land) ?: handler.onUnreadAbove()
                }
            }
            composerTop()
            if (bottom != null) bottom() else ChatComposer(
                state.draft, { state.draft = it }, ::send,
                replyTo = state.replyTo, onCancelReply = { state.replyTo = null },
                agents = state.docked, dockSelected = state.dockPick, onDockSelect = { state.dockPick = it },
                placeholder = state.hint, running = state.running, onStop = handler::onStop,
                extras = handler.extras(), extrasOpen = state.extrasOpen, onExtras = { state.extrasOpen = it },
                chips = state.chips, chipNote = state.chipNote, onMention = handler.onMention, marks = state.marks,
            )
        }
        selecting?.let { m -> TextPicker(m.text) { selecting = null } }
    }
}

/** 选择文本: 气泡的长按已经给了菜单, 范围选择放进弹层, 里面的字可以拖选, 用系统的复制。 */
@Composable
private fun TextPicker(text: String, onDismiss: () -> Unit) {
    Sheet(onDismiss) {
        SheetHeader("选择文本")
        SelectionContainer(Modifier.padding(horizontal = 20.dp, vertical = 8.dp).heightIn(max = PICKER_MAX).verticalScroll(rememberScrollState())) {
            BasicText(text, style = TextStyle(color = Aioa.colors.text, fontSize = 16.sp, lineHeight = 24.sp, fontFamily = LocalFonts.current.text))
        }
    }
}

private val PICKER_MAX = 420.dp

/**
 * 把 id 那条 (连同它上方的分隔线) 放到线程顶部: 倒序列表里先让它贴底, 再往回滚它上沿到顶的距离;
 * 它下面不够一屏时停在底部 (都看得见)。返回是否找到了这条。
 */
private suspend fun landOn(list: LazyListState, msgs: List<ChatMsg>, id: String): Boolean {
    val i = msgs.indexOfFirst { it.id == id }
    if (i < 0) return false
    // 列表还没量过时 scrollToItem 之后的 layoutInfo 是旧的: 等第一次布局
    snapshotFlow { list.layoutInfo.totalItemsCount }.first { it > 0 }
    list.scrollToItem(msgs.size - 1 - i)
    val info = list.layoutInfo
    val item = info.visibleItemsInfo.firstOrNull { it.key == id } ?: return true
    // 偏移按列表方向 (倒序时从底往上) 量, 这里是它上沿到可见区顶的距离
    val room = info.viewportEndOffset - info.afterContentPadding - (item.offset + item.size)
    if (room > 0) list.scrollBy(-room.toFloat())
    return true
}
