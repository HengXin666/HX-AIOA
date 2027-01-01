package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.ChatDirectory
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.revealIn
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** 群列表的一行: 有消息的群与只建了资料还没消息的群合在一起; alerts: 未读里会提醒的条数, muted: 生效的提醒是免打扰 (群 > 域 > 全局, #259)。 */
data class GroupRowData(val key: String, val meta: ChatMeta?, val last: ServerFrame.Msg?, val unread: Int, val atMe: Boolean = false, val alerts: Int = 0, val muted: Boolean = false) {
    val pinned get() = meta?.pinned == true
    val order get() = last?.ts ?: meta?.updated ?: 0L
}

/**
 * 群聊的入口 (#528 拆开): 会话列表 ConvList, 正在看的群 RoomSession, 发送 ChatSender 各管一块,
 * 这里只把它们接起来并保留原来的名字给页面用; 页面导航的一次性标记 (群设置直达, 邀请码等) 也在这里。
 * 群来自消息自带的 channel (推送方决定); 归哪个项目与域看服务端的 ProjectsView (#259)。
 */
class ChatGroups(
    private val context: Context,
    private val scope: CoroutineScope,
    private val db: MessageDb,
    socketSend: (String) -> Boolean,
) {
    val directory = ChatDirectory(context, scope)
    val presence = com.hengxin.aioa.ui.chat.ChatPresence()
    val tags = com.hengxin.aioa.ui.chat.ChatTags(context, scope)
    val topics = com.hengxin.aioa.ui.chat.TopicState(context)
    val topicRefs = com.hengxin.aioa.ui.chat.TopicRefStore(context, scope, topics, { room, id -> openAt(room, 0); topics.show(room, id) }, { directory.title(it) }, { room, id -> topics.page(room, id).onSuccess { topics.upsert(it.first) } }) // 正文 议题#号 胶囊 (#1782), 点了跨群进议题; 长按卡 (#1838)
    /** 进行中的回合卡 (#22166): 临时帧按群收在内存, 打开 / 刷新群时取一次整份。 */
    val live = com.hengxin.aioa.ui.chat.LiveTurnState(context, scope)
    val list = ConvList(scope, db, directory)
    val room = RoomSession(context, scope, db, directory, live, list)
    val sender = ChatSender(context, scope, socketSend, directory, room)

    // ---- 会话列表 ----
    val summaries by list::summaries
    fun rows(): List<GroupRowData> = list.rows()
    fun reload() = list.reload()
    fun markSeen(seqs: Collection<Long>) = list.markSeen(seqs)
    fun readAll(keys: Collection<String>) = list.readAll(keys)

    // ---- 正在看的群 ----
    val open by room::open
    var page by room::page
    val messages get() = room.messages
    var replyTo by room::replyTo
    val hasMore by room::hasMore
    var jump by room::jump
    val opened by room::opened
    val loadingOlder get() = room.loadingOlder
    val visit get() = room.visit
    internal val history get() = room.history
    internal fun streamOf(visit: Int, make: () -> com.hengxin.aioa.ui.chat.GroupRoom) = room.streamOf(visit, make)
    var error by room::error
        private set

    // ---- 发送 ----
    val pending get() = sender.pending
    val sendTick by sender::sendTick
    fun pendingHere(topic: Long? = null): List<Pending> = sender.pendingHere(topic)
    fun typing() = sender.typing()
    fun send(text: String, mentions: List<String> = emptyList(), topic: Long? = null): Boolean = sender.send(text, mentions, topic)
    fun sendFile(uri: android.net.Uri, caption: String, retryOf: Pending? = null) = sender.sendFile(uri, caption, retryOf)
    fun retry(p: Pending) = sender.retry(p)
    fun forward(msg: ServerFrame.Msg, target: String): Boolean = sender.forward(msg, target)
    fun sendBundle(target: String, from: String, seqs: List<Long>): Boolean = sender.sendBundle(target, from, seqs)

    // ---- 页面导航的一次性标记 ----
    /** 长按菜单 "重命名" 直达群资料时置 true, 名字一行进来就是编辑态, 用完置回 (#535)。 */
    var editName by mutableStateOf(false)
    /** 资料卡点 "Agent 设置" 时要定位的 Agent keyId, 群设置页用完置空。 */
    var settingsAgent by mutableStateOf<String?>(null)
    /** 会话输入卡 + 菜单点 "接入 Agent" (#565): 群设置直接叠上接入页, 关掉回会话。 */
    var settingsConnect by mutableStateOf(false)
    /** 议题页 + 菜单点 "接入 Agent" (#844): 接入页预选本议题, 群设置用完置空。 */
    var connectTopic by mutableStateOf<com.hengxin.aioa.proto.AgentConnect.Topic?>(null)
    var favoritesOpen by mutableStateOf(false)
    // 从邀请链接拉起 App 时带来的邀请码, 群列表看到后弹出加入框
    var pendingInvite by mutableStateOf<String?>(null)
    /** 外壳右上菜单的 "新建群聊" (#139): 群列表看到后弹出新建框。 */
    var pendingNewGroup by mutableStateOf(false)
    private val composers = mutableMapOf<String, com.hengxin.aioa.ui.chat.ComposerState>()

    /** 每个群一份输入栏状态 (草稿, @ 列表), 离开会话页再回来还在。 */
    fun composerOf(key: String): com.hengxin.aioa.ui.chat.ComposerState = composers.getOrPut(key) { com.hengxin.aioa.ui.chat.ComposerState() }
    /** 别的页要求打开某个群时加一, 主界面据此切到消息栏。 */
    var focusTick by mutableStateOf(0)
        private set

    /** 页面上的一次性提示 (转发失败等), 显示在会话页顶部的错误条。 */
    fun notify(msg: String) { error = msg }
    var syncing by mutableStateOf(false)
        private set
    var onCleared: ((String, Long) -> Unit)? = null // 某个群被清空到 seq 时通知外层 (总览的今日消息等内存列表一起删)
    var onSettings: (JSONObject) -> Unit = {} // 账号设置下发时交给外层 (首页标签, #139)

    /** 下拉同步: 群资料, 收藏, 标签都重新拉一次。 */
    fun syncNow() {
        if (syncing) return
        syncing = true
        scope.launch {
            val settings = loadSettings()
            directory.syncNow()
            settings.join()
            reload()
            syncing = false
        }
    }

    fun loadSettings() = scope.launch(Dispatchers.IO) {
        val r = Api.call(context, GET, listOf(Constants.SETTINGS_PATH))
        withContext(Dispatchers.Main) { r.body?.optJSONObject("settings")?.let(::applySettings) }
    }

    /** 设置变化 (本机或其它设备改了标签) 时直接套用。 */
    fun applySettings(settings: JSONObject) {
        tags.apply(settings).also { onSettings(settings) }
    }

    /** 群资料变了: 其它设备读过的群本机也算已读, 被清空的群删掉本地记录。 */
    fun applyReads() {
        val metas = directory.metas.values.filter { it.read > 0 || it.cleared > 0 }
        // 群资料换了也重算列表: 服务端未读基线 (#529) 随它来
        if (metas.isEmpty()) return reload()
        scope.launch {
            withContext(Dispatchers.IO) {
                metas.forEach { m ->
                    if (m.read > 0) db.markGroupRead(m.channel, m.read)
                    if (m.cleared > 0) db.clearGroup(m.channel, m.cleared)
                }
            }
            metas.filter { it.cleared > 0 }.forEach { m -> onCleared?.invoke(m.channel, m.cleared); room.cleared(m.channel, m.cleared) }
            // 别的设备删了正在看的群
            if (metas.any { it.channel == open && it.deleted > 0 } && messages.isEmpty()) close()
            reload()
        }
    }

    /** 清空聊天记录: 服务端存档一起删, 其它设备收到 chat_sync 后也会删。 */
    fun clearHistory(key: String, done: (String?) -> Unit) {
        scope.launch {
            val r = withContext(Dispatchers.IO) { directory.clear(key) }
            val upTo = r.getOrDefault(0L)
            if (upTo > 0) {
                withContext(Dispatchers.IO) { db.clearGroup(key, upTo) }
                room.cleared(key, upTo)
                onCleared?.invoke(key, upTo)
                reload()
                directory.refreshChats()
            }
            done(r.exceptionOrNull()?.message)
        }
    }

    /** 删除群: 服务端连 Agent 与成员一起删, 本地删记录, 正在看就退出。 */
    fun deleteGroup(key: String, done: (String?) -> Unit) {
        scope.launch {
            val r = withContext(Dispatchers.IO) { directory.deleteGroup(key) }
            r.onSuccess { upTo ->
                withContext(Dispatchers.IO) { db.clearGroup(key, upTo) }
                onCleared?.invoke(key, upTo)
                if (open == key) close()
                tags.forget(key)
                directory.refreshChats()
                reload()
            }
            done(r.exceptionOrNull()?.message)
        }
    }

    fun openGroup(key: String) = room.openGroup(key)

    /** 回到前台时重读正在看的群: 后台期间 :link 进程收进库的消息, 界面连接不会再补发。 */
    fun refreshOpen() = room.refreshOpen()

    /** 上滑到顶时向前翻一页群流; 往前取 limit 条 (定位原消息时按 MsgReveal.limit 一次取到目标, #2126)。 */
    fun loadOlder(limit: Int = Constants.OLDER_PAGE) = room.loadOlder(limit) { com.hengxin.aioa.ui.chat.GroupReactions.refetched(this, it) }

    /** 撤回或删除一条消息: 成功后按服务端返回的墓碑直接更新, 其它设备由推送同步。 */
    fun remove(msg: ServerFrame.Msg, mode: String) {
        if (mode == MessageDb.LOCAL_MODE) return room.hideLocal(msg)
        scope.launch {
            val r = withContext(Dispatchers.IO) { history.remove(msg.seq, mode).onSuccess { db.insert(it) } }
            r.onSuccess { onMessage(it) }.onFailure { error = it.message }
        }
    }

    /** 服务端说本机断线太久: 丢掉 floor 之前的本地缓存, 正在看的群重读。 */
    fun dropBefore(floor: Long) = room.dropBefore(floor)

    /** 重连补拉被截断 (#531 welcome.trunc): 正在看的群重拉最新一页。 */
    fun refetchOpen() = room.refetchOpen()

    /** 从待办, 插件页等处打开某个群; seq 大于 0 时再翻到那条消息。 */
    fun openAt(key: String, seq: Long) {
        openGroup(key)
        if (seq > 0) room.markDeep()
        focusTick += 1
        if (seq <= 0) return
        scope.launch {
            var waited = 0
            while (messages.isEmpty() && waited < OPEN_WAIT_TRIES) {
                delay(JUMP_POLL_MS)
                waited++
            }
            jumpTo(seq)
        }
    }

    /** 点引用与各处定位跳到原消息 (#2126, 切点 ui.chat.message.reveal, 同 Web): 见 chat/RevealJump.kt 的 revealIn。 */
    fun jumpTo(seq: Long, id: String? = null) {
        val key = open ?: return
        scope.launch { revealIn(key, seq, id) }
    }

    /** 往前翻页直到已读位置之后的第一条在本地 (或翻完), 最多 pages 页。 */
    suspend fun reach(read: Long, pages: Int) = room.reach(read, pages) { loadOlder() }

    fun close() {
        room.close()
        reload()
    }

    fun flushRead() = room.flushRead()

    /** 上屏即读 (#530): 正在看的群里看得见的最新一条。 */
    fun seen(seq: Long) = room.seen(seq)

    /** 新消息已入库后调用: 待发换成回显, 正在看的群直接追加 (上屏才算已读, #530), 群列表重算; 墓碑替换或删掉原消息。 */
    fun onMessage(msg: ServerFrame.Msg) {
        sender.echoed(msg.cid)
        room.onMessage(msg)
        reload()
    }

    fun clearError() {
        error = null
        directory.error = null
        tags.error = null
    }

    private companion object {
        const val GET = "GET"
        const val JUMP_POLL_MS = 30L
        const val OPEN_WAIT_TRIES = 40
    }
}
