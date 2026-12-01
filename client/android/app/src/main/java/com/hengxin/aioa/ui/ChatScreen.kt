package com.hengxin.aioa.ui

import androidx.activity.compose.BackHandler
import com.hengxin.aioa.ui.feed.FeedView
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import android.text.format.DateUtils
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.R
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Icon
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.MailView
import com.hengxin.aioa.ui.chat.ComposerState
import com.hengxin.aioa.ui.chat.MentionOps
import com.hengxin.aioa.ui.chat.RoomApi
import com.hengxin.aioa.ui.chat.RoomMember
import com.hengxin.aioa.ui.chat.SubBar
import kotlinx.coroutines.launch

internal val PAD = 12.dp
private val ONLINE = Color(0xFF34C759)
private val OFFLINE = Color(0xFFFF9500)
private val PILL = RoundedCornerShape(50)
private const val MENTION_PAGES = 20
private const val BACK_ROTATE = 90f
/** 消息栏: 群列表 / 收藏 / 某个群的消息 / 群设置。 */
@Composable
fun ChatScreen(model: ChatModel) {
    val g = model.groups
    if (g.favoritesOpen) {
        BackHandler { g.favoritesOpen = false }
        KeepState("chat:fav") { FavoritesPage(model) { g.favoritesOpen = false } }
        return
    }
    val open = g.open
    if (open == null) {
        KeepState("chat:list") { GroupList(model) }
        return
    }
    if (g.page == ChatPage.SETTINGS) {
        BackHandler { g.page = ChatPage.CHAT }
        KeepState("chat:set:$open") { GroupSettingsPage(model, open) { g.page = ChatPage.CHAT } }
        return
    }
    BackHandler { g.close() }
    val picking = remember(open) { Picking() }
    BackHandler(enabled = picking.on) { picking.stop() }
    var forwarding by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    // 真人与群 Agent 点头像出资料卡 (#136), 主人在 Agent 资料卡里改名换头像; 主人点其它非真人发送者的头像直接改 (#123 #128 #121)
    var sender by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    var profile by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    // 点开的合并转发卡片 (整条消息, 取详情时带它的 seq 作 via)
    var bundle by remember { mutableStateOf<ServerFrame.Msg?>(null) }
    val context = androidx.compose.ui.platform.LocalContext.current
    val isOwner = remember { com.hengxin.aioa.config.Auth.load(context)?.role == com.hengxin.aioa.ui.chat.ROLE_OWNER }
    val dir = g.directory
    val meta = dir.metas[open]
    // 草稿跟着群存在 ChatGroups 里: 从 "更多" 进群设置 / 收藏再回来不丢 (#139)
    val composer = remember(open) { g.composerOf(open) }
    // 群资料版本变了 (有人进出, 改身份, 改头像) 重拉; 第一页走 ETag, 没变是 304
    val members by androidx.compose.runtime.produceState(emptyList<RoomMember>(), open, meta?.shared, meta?.updated) {
        // @ 候选与资料卡要认得全群 (#139): 按页拉完 (最多 MENTION_PAGES 页), 第一页走 ETag 缓存
        if (meta?.shared == true) {
            val api = RoomApi(context)
            val all = mutableListOf<RoomMember>()
            var cursor: String? = null
            for (i in 0 until MENTION_PAGES) {
                val p = api.page(open, cursor = cursor).getOrNull() ?: break
                all += p.members
                value = all.distinctBy { it.id }
                cursor = p.next ?: break
            }
        }
    }
    val candidates = remember(meta, members) { MentionOps.candidates(meta, members, Me.uid) }
    val atNames = remember(candidates) { MentionOps.names(candidates) }
    val roles = remember(members) { members.associate { MentionOps.USER_PREFIX + it.id to MentionOps.roleLabel(it.role) } }
    val faces = remember(members) { members.mapNotNull { m -> m.avatar?.let { MentionOps.USER_PREFIX + m.id to it } }.toMap() }
    // 通知头像索引 (#151): 群成员头像记下来, :link 进程发通知时用
    LaunchedEffect(faces) { if (faces.isNotEmpty()) kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { com.hengxin.aioa.data.AvatarIndex.addMembers(context, faces) } }
    val agentSids = meta?.agents?.mapNotNull { it.sourceId }?.toSet().orEmpty()
    val actions = BubbleActions(
        onReply = { g.replyTo = it },
        onForward = { forwarding = it },
        onFavorite = dir::toggleFavorite,
        isFavorite = dir::isFavorite,
        digests = dir.digests().filter { it.channel != open }.map { it.channel to (it.title ?: it.channel) },
        onDigest = { m, key -> g.forward(m, key) },
        onJump = g::jumpTo,
        onRemove = g::remove,
        onAvatar = { m ->
            when {
                // 多选中点头像只是勾选这条, 不弹资料卡 (#139)
                picking.on -> picking.toggle(m.seq)
                targetOf(meta, members, m) != null -> profile = m
                isOwner && m.sid?.startsWith(MentionOps.USER_PREFIX) == false -> sender = m
            }
        },
        onAvatarLong = { m -> targetOf(meta, members, m)?.let(composer::mention) },
        onSelect = { m -> if (picking.on) picking.toggle(m.seq) else picking.start(m.seq) },
        onBundle = { m -> if (m.bundle != null) bundle = m },
        admin = meta?.canManage == true,
        look = { m -> SenderLook(roles[m.sid], m.sid in agentSids || com.hengxin.aioa.ui.chat.Names.isAgent(m.sid), faces[m.sid]) },
        atNames = atNames,
        // 网盘可用时文件消息长按多一项 "存到网盘" (#154)
        onSaveDrive = if (com.hengxin.aioa.ui.drive.DriveGate.on == true) { m -> m.file?.let { f -> com.hengxin.aioa.ui.drive.DriveTransfers.ui.launch { com.hengxin.aioa.ui.drive.saveChatFile(context, f) } } } else null,
    )
    CompositionLocalProvider(com.hengxin.aioa.ui.feed.LocalFeedTags provides (meta?.tags ?: com.hengxin.aioa.ui.feed.DEFAULT_TAGS)) { Column(Modifier.fillMaxSize().imePadding()) {
        if (picking.on) SubBar("已选 ${picking.seqs?.size ?: 0} 条", "", { picking.stop() }, right = null, back = "x")
        else RoomBar(model, open) { g.close() }
        val err = g.error ?: dir.error
        if (err != null) ErrorNote(err, Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 4.dp), onDismiss = { g.clearError() })
        // 进群设置再回来时停在原来的位置; 换群或退出群后是新的一页
        if (meta?.isMail == true) {
            KeepState("chat:mail:${g.visit}") { MailView(g.messages.lastOrNull()?.seq, Modifier.weight(1f)) }
        } else if (meta?.isFeed == true) {
            KeepState("chat:feed:$open:${g.visit}") { FeedView(g.messages, Modifier.weight(1f)) }
        } else {
            // 不认识的展示方式 (规范 §11): 先按聊天显示, 提示升级 (#139)
            meta?.view?.takeIf { it !in KNOWN_VIEWS }?.let { v -> ViewHint(v) }
            // 装了待办插件的群: 顶上切 聊天 / 待办
            var todo by rememberSaveable(open) { mutableStateOf(false) }
            if (meta?.agents?.any { it.plugin in TODO_PLUGINS } == true) com.hengxin.aioa.ui.todo.ChatTodoTabs(todo) { todo = it }
            if (todo) KeepState("chat:todo:$open") {
                // 看 "全部待办" 时来源消息可能在别的群: 本群就地定位, 别的群进去再定位
                com.hengxin.aioa.ui.todo.TodoBoard(model.spaces, open, { ch, seq -> todo = false; if (ch == open) g.jumpTo(seq) else model.groups.openAt(ch, seq) }, Modifier.weight(1f))
            }
            else {
                KeepState("chat:msg:$open:${g.visit}") { MessageList(model, open, actions, picking, Modifier.weight(1f)) }
                if (picking.on) SelectBar(model, open, picking)
                else ChatComposer(
                    g, composer, candidates, if (meta?.isDm == true) "发消息" else "发消息, 输入 @ 叫人或 Agent",
                    listOf(
                        "list-checks" to ("多选" to { picking.start(null) }),
                        "star" to ("收藏" to { g.favoritesOpen = true }),
                        "settings" to ((if (meta?.isDm == true) "聊天设置" else "群设置") to { g.page = ChatPage.SETTINGS }),
                    ),
                )
            }
        }
    } }
    forwarding?.let { m -> ForwardDialog(model, m) { forwarding = null } }
    profile?.let { m -> ProfileSheet(model, open, m, members, composer, if (isOwner) ({ profile = null; sender = m }) else null) { profile = null } }
    bundle?.let { m -> m.bundle?.let { b -> com.hengxin.aioa.ui.chat.BundleView(b, m.seq) { bundle = null } } }
    sender?.let { m -> com.hengxin.aioa.ui.chat.SenderEditSheet(m.sid.orEmpty(), com.hengxin.aioa.ui.chat.Names.of(m), dir) { sender = null } }
}

/** 普通页面标题行 (群列表等在用)。 */
@Composable
internal fun Header(title: String, online: Boolean, onBack: (() -> Unit)? = null, action: (@Composable () -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(horizontal = PAD, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) BackButton(onBack)
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, maxLines = 1)
        Box(Modifier.padding(start = 8.dp).size(8.dp).background(if (online) ONLINE else OFFLINE, CircleShape))
        Text(
            stringResource(if (online) R.string.status_online else R.string.status_offline),
            Modifier.padding(start = 4.dp).weight(1f),
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.outline,
        )
        action?.invoke()
    }
}

@Composable
internal fun BackButton(onBack: () -> Unit) {
    Box(Modifier.size(36.dp).clickable(onClick = onBack), contentAlignment = Alignment.Center) {
        Icon("chevron-down", MaterialTheme.colorScheme.onSurface, 22.dp, Modifier.rotate(BACK_ROTATE))
    }
}

private val KNOWN_VIEWS = setOf(com.hengxin.aioa.ui.chat.VIEW_CHAT, com.hengxin.aioa.ui.chat.VIEW_MAIL, com.hengxin.aioa.ui.chat.VIEW_FEED)

@Composable
private fun ViewHint(view: String) {
    Text(
        "这个群的展示方式 \"$view\" 需要新版 App 或插件, 先按聊天显示。",
        Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.surfaceVariant).padding(horizontal = 14.dp, vertical = 8.dp),
        fontSize = 12.sp,
        color = MaterialTheme.colorScheme.outline,
    )
}

// 待办插件迁移后群里 Agent 的 plugin 是新 id, 没升级的服务端仍是旧 id
private val TODO_PLUGINS = setOf(com.hengxin.aioa.Constants.TODO_PLUGIN, "todo")

@Composable
private fun MessageList(model: ChatModel, group: String, actions: BubbleActions, picking: Picking, modifier: Modifier) {
    val g = model.groups
    val todoGroup = g.directory.metas[group]?.agents?.any { it.plugin in TODO_PLUGINS } == true
    val src = ThreadSource(
        group, g.messages, g.pending, g.sendTick, model::isMine, showSender = group != MessageDb.MEMO_GROUP,
        onLoadOlder = g::loadOlder, onRetry = g::retry, jump = { g.jump }, onJumped = { g.jump = null },
    )
    ChatThread(
        src, actions, picking, modifier,
        // 待办群: 消息下面挂它生出来的待办, 点开看详情 (#122)
        below = if (todoGroup) ({ m, mine -> com.hengxin.aioa.ui.todo.TodoChips(model.spaces, group, m.seq, mine) { seq -> g.jumpTo(seq) } }) else null,
    )
}

/** 消息列表里的日期分隔 (ChatThread 用)。 */
@Composable
internal fun DayChip(ts: Long, modifier: Modifier) {
    val context = LocalContext.current
    val text = when {
        DateUtils.isToday(ts) -> "今天"
        DateUtils.isToday(ts + DateUtils.DAY_IN_MILLIS) -> "昨天"
        else -> DateUtils.formatDateTime(context, ts, DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_SHOW_WEEKDAY)
    }
    Box(modifier.fillMaxWidth().padding(vertical = 10.dp), contentAlignment = Alignment.Center) {
        Text(
            text,
            Modifier.background(MaterialTheme.colorScheme.surfaceVariant, PILL).padding(horizontal = 10.dp, vertical = 3.dp),
            fontSize = 12.sp,
            color = MaterialTheme.colorScheme.outline,
        )
    }
}
