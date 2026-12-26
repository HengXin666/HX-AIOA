package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.GroupSummary
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.data.replacedBy
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.MsgRef
import com.hengxin.aioa.proto.SendAck
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.ChatDirectory
import com.hengxin.aioa.ui.chat.ChatHistory
import com.hengxin.aioa.ui.chat.ChatMeta
import com.hengxin.aioa.ui.chat.GroupRoom
import com.hengxin.aioa.ui.chat.OpenRead
import com.hengxin.aioa.ui.chat.pageUnread
import com.hengxin.aioa.ui.chat.plainPreview
import com.hengxin.aioa.ui.chat.takeIn
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.util.UUID

/** 群列表的一行: 有消息的群与只建了资料还没消息的群合在一起; alerts: 未读里会提醒的条数, muted: 生效的提醒是免打扰 (群 > 域 > 全局, #259)。 */
data class GroupRowData(val key: String, val meta: ChatMeta?, val last: ServerFrame.Msg?, val unread: Int, val atMe: Boolean = false, val alerts: Int = 0, val muted: Boolean = false) {
    val pinned get() = meta?.pinned == true
    val order get() = last?.ts ?: meta?.updated ?: 0L
}
private const val PROGRESS_STEP = 0.02f
// 只发文件时的正文, 通知和列表预览用它; 气泡里有文件卡时不再重复显示
const val FILE_TEXT_PREFIX = "[文件] "

// 群来自消息自带的 channel (推送方决定); 归哪个项目与域看服务端的 ProjectsView (#259)
class ChatGroups(
    private val context: Context,
    private val scope: CoroutineScope,
    private val db: MessageDb,
    private val socketSend: (String) -> Boolean,
) {
    val directory = ChatDirectory(context, scope)
    val presence = com.hengxin.aioa.ui.chat.ChatPresence()
    val tags = com.hengxin.aioa.ui.chat.ChatTags(context, scope)
    val topics = com.hengxin.aioa.ui.chat.TopicState(context)
    val topicRefs = com.hengxin.aioa.ui.chat.TopicRefStore(context, scope, topics, { room, id -> openAt(room, 0); topics.show(room, id) }, { directory.title(it) }, { room, id -> topics.page(room, id).onSuccess { topics.upsert(it.first) } }) // 正文 议题#号 胶囊 (#1782), 点了跨群进议题; 长按卡 (#1838)
    /** 进行中的回合卡 (#22166): 临时帧按群收在内存, 打开 / 刷新群时取一次整份。 */
    val live = com.hengxin.aioa.ui.chat.LiveTurnState(context, scope)
    private var typedAt = 0L
    var summaries by mutableStateOf<List<GroupSummary>>(emptyList())
        private set
    var open by mutableStateOf<String?>(null)
        private set
    var page by mutableStateOf(ChatPage.CHAT)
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
    /** 自己发出一条就加一, 消息列表据此滚到底部。 */
    var sendTick by mutableStateOf(0)
        private set
    val messages = mutableStateListOf<ServerFrame.Msg>()
    // 各群的待发都在这里, 离开群不清, 回显或超时才变
    val pending = mutableStateListOf<Pending>()
    fun pendingHere(topic: Long? = null): List<Pending> = open?.let { k -> pending.filter { it.group == k && it.topic == topic } }.orEmpty()
    var replyTo by mutableStateOf<ServerFrame.Msg?>(null)
    var hasMore by mutableStateOf(false)
        private set
    var jump by mutableStateOf<Long?>(null)
    /** 这次打开前的已读位置与本地未读数 (#399): 会话停在第一条未读; 打开时要定位到别的消息 (openAt) 时 deep。 */
    var opened by mutableStateOf<OpenRead?>(null)
        private set
    private var deep = false
    var error by mutableStateOf<String?>(null)
        private set

    /** 页面上的一次性提示 (转发失败等), 显示在会话页顶部的错误条。 */
    fun notify(msg: String) { error = msg }
    var syncing by mutableStateOf(false)
        private set
    private var loadingOlder = false
    private var cloudEnd = false
    private val history = ChatHistory(context)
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

    fun rows(): List<GroupRowData> {
        val metas = directory.metas
        val fromDb = summaries.map { GroupRowData(it.key, metas[it.key], it.last, it.unread, it.atMe, it.alerts, it.quiet) }
        val known = fromDb.map { it.key }.toSet()
        // 没消息的群在建过资料或清空过时显示 (清空只删消息, 不删群)
        val empty = metas.values.filter { it.channel !in known && it.deleted == 0L && (it.configured || it.cleared > 0) }.map { GroupRowData(it.channel, it, null, 0) }
        return (fromDb + empty).sortedWith(compareByDescending<GroupRowData> { it.pinned }.thenByDescending { it.order })
    }

    fun reload() {
        scope.launch { summaries = withContext(Dispatchers.IO) { db.groups(Me.uid) } }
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
        if (metas.isEmpty()) return
        scope.launch {
            withContext(Dispatchers.IO) {
                metas.forEach { m ->
                    if (m.read > 0) db.markGroupRead(m.channel, m.read)
                    if (m.cleared > 0) db.clearGroup(m.channel, m.cleared)
                }
            }
            metas.filter { it.cleared > 0 }.forEach { m -> onCleared?.invoke(m.channel, m.cleared) }
            metas.firstOrNull { it.channel == open && it.cleared > 0 }?.let { m -> messages.removeAll { it.seq <= m.cleared } }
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
                if (open == key) messages.removeAll { it.seq <= upTo }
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

    // 第几次打开群: 消息列表的保存状态按次区分, 重新进群从最新一条开始
    var visit = 0
        private set
    // 这次打开的群流会话状态 (#1088): 离开群流页 (进议题, 群设置) 时页面拆掉, 它留着, 回来接着用
    private var stream: Pair<Int, GroupRoom>? = null

    internal fun streamOf(visit: Int, make: () -> GroupRoom): GroupRoom =
        stream?.takeIf { it.first == visit }?.second ?: make().also { stream = visit to it }

    fun openGroup(key: String) {
        if (open == key) return
        visit += 1
        open = key
        page = ChatPage.CHAT
        replyTo = null
        messages.clear()
        hasMore = false
        cloudEnd = false
        opened = null
        deep = false
        fromDb(key, first = true)
        live.load(key)
    }

    /** 回到前台时重读正在看的群: 后台期间 :link 进程收进库的消息, 界面连接不会再补发。 */
    fun refreshOpen() {
        open?.let { fromDb(it, first = false); live.load(it) }
    }

    private fun fromDb(key: String, first: Boolean) = scope.launch {
        // 已读位置要在下面标已读之前取: 本机与其它设备 (群资料) 读到的较大者
        val synced = directory.metas[key]?.read ?: 0L
        val (list, at) = withContext(Dispatchers.IO) {
            db.inGroup(key, Constants.HISTORY_PAGE) to if (first) maxOf(db.groupRead(key), synced).let { it to db.unreadAfter(key, it) } else null
        }
        if (open != key) return@launch
        // 本地不满一页也允许继续上翻, 由云端补
        if (first) hasMore = true
        at?.let { (read, total) -> opened = OpenRead(read, total, deep) }
        // 未读开头不在本页: 页前条数以服务端为准 (本机库可能缺装机前的消息)
        if (at != null && (list.firstOrNull()?.seq ?: 0L) > at.first) launch {
            val n = withContext(Dispatchers.IO) { pageUnread(history, key, list, at.first) } ?: return@launch
            if (open == key) opened = opened?.takeIf { it.read == at.first }?.copy(total = n)
        }
        // 读库期间可能已有新消息追加进来, 合并去重; 已加载的更早几页保留
        val merged = (list + messages).distinctBy { it.seq }.sortedBy { it.seq }
        if (merged.size != messages.size) {
            messages.clear()
            messages.addAll(merged)
        }
        // 进群就算读到最后一条, 不管这次有没有新行
        merged.lastOrNull()?.let { markRead(key, it.seq) }
        if (first && list.size < Constants.HISTORY_PAGE) loadOlder()
    }

    /** 上滑到顶时向前翻一页群流 (#1326, OLDER_PAGE 条): 先读本地库, 本地不够一页再向云端只要群流并落库。 */
    fun loadOlder() {
        val key = open ?: return
        val first = messages.firstOrNull()?.seq ?: Long.MAX_VALUE
        if (loadingOlder || !hasMore) return
        loadingOlder = true
        scope.launch {
            val list = withContext(Dispatchers.IO) {
                val local = db.inStream(key, Constants.OLDER_PAGE, first)
                if (local.size >= Constants.OLDER_PAGE) return@withContext local
                val remote = history.before(key, local.firstOrNull()?.seq ?: first, Constants.OLDER_PAGE - local.size)
                remote.forEach { db.insert(it) }
                // 云端也翻到头了才算没有更多
                cloudEnd = remote.size < Constants.OLDER_PAGE - local.size
                remote.filter { it.deleted != MessageDb.DELETE_MODE && !db.isHidden(it.seq) } + local
            }
            if (open == key) {
                messages.addAll(0, com.hengxin.aioa.ui.chat.GroupReactions.refetched(this@ChatGroups, list).filter { m -> messages.none { it.seq == m.seq } })
                hasMore = !cloudEnd || list.size >= Constants.OLDER_PAGE
            }
            loadingOlder = false
        }
    }

    /** 撤回或删除一条消息: 成功后按服务端返回的墓碑直接更新, 其它设备由推送同步。 */
    fun remove(msg: ServerFrame.Msg, mode: String) {
        if (mode == MessageDb.LOCAL_MODE) return hideLocal(msg)
        scope.launch {
            val r = withContext(Dispatchers.IO) { history.remove(msg.seq, mode).onSuccess { db.insert(it) } }
            r.onSuccess { onMessage(it) }.onFailure { error = it.message }
        }
    }

    /** 只删本机这条 (#139): 不发服务端, 群里别人照样能看到; 之后翻页或补拉也不再显示。 */
    private fun hideLocal(msg: ServerFrame.Msg) {
        messages.removeAll { it.seq == msg.seq }
        if (replyTo?.seq == msg.seq) replyTo = null
        scope.launch {
            withContext(Dispatchers.IO) { db.hideLocal(msg.seq) }
            reload()
        }
    }

    /** 服务端说本机断线太久: 丢掉 floor 之前的本地缓存, 正在看的群重读。 */
    fun dropBefore(floor: Long) {
        scope.launch {
            withContext(Dispatchers.IO) { db.dropBefore(floor) }
            open?.let { key -> messages.removeAll { it.seq < floor }; fromDb(key, first = false) }
            reload()
        }
    }

    /** 从待办, 插件页等处打开某个群; seq 大于 0 时再翻到那条消息。 */
    fun openAt(key: String, seq: Long) {
        openGroup(key)
        if (seq > 0) deep = true
        focusTick += 1
        if (seq <= 0) return
        scope.launch {
            var waited = 0
            while (messages.isEmpty() && waited < OPEN_WAIT_TRIES) {
                kotlinx.coroutines.delay(JUMP_POLL_MS)
                waited++
            }
            jumpTo(seq)
        }
    }

    /** 点引用跳到原消息: 不在当前页就往前翻, 最多翻几页。 */
    fun jumpTo(seq: Long) {
        scope.launch {
            var tries = 0
            while (messages.none { it.seq == seq } && hasMore && tries < MAX_JUMP_PAGES) {
                loadOlder()
                while (loadingOlder) kotlinx.coroutines.delay(JUMP_POLL_MS)
                tries++
            }
            jump = if (messages.any { it.seq == seq }) seq else null
            if (jump == null) error = "原消息已不在本地"
        }
    }

    /** 往前翻页直到已读位置之后的第一条在本地 (或翻完), 最多 pages 页。 */
    suspend fun reach(read: Long, pages: Int) {
        var tries = 0
        while (hasMore && (messages.firstOrNull()?.seq ?: Long.MAX_VALUE) > read && tries++ < pages) {
            loadOlder()
            while (loadingOlder) delay(JUMP_POLL_MS)
        }
    }

    fun close() {
        val key = open
        if (key != null) messages.lastOrNull()?.let { directory.reportRead(key, it.seq) }
        open = null
        stream = null
        page = ChatPage.CHAT
        replyTo = null
        messages.clear()
        reload()
    }

    fun flushRead() {
        val key = open ?: return
        messages.lastOrNull()?.let { directory.reportRead(key, it.seq) }
    }

    /** 正在输入: 每 TYPING_THROTTLE_MS 最多报一次; 备忘和关了提示的群不报。 */
    fun typing() {
        val key = open ?: return
        val now = System.currentTimeMillis()
        if (key == MessageDb.MEMO_GROUP || directory.metas[key]?.hideTyping == true || now - typedAt < Constants.TYPING_THROTTLE_MS) return
        if (socketSend(Frames.typing(key))) typedAt = now
    }

    /** 发到当前群: 本地先显示, 服务端回来同 cid 的消息后替换。 */
    fun send(text: String, mentions: List<String> = emptyList(), topic: Long? = null): Boolean {
        val key = open ?: return false
        val body = text.trim()
        if (body.isEmpty()) return false
        val cid = UUID.randomUUID().toString()
        val reply = replyTo
        val ref = reply?.let { MsgRef(it.seq, it.src, plainPreview(it.text).take(REPLY_EXCERPT)) }
        val ok = socketSend(Frames.send(cid, body, channelOf(key), reply?.seq, mentions = mentions, topic = topic))
        typedAt = 0L
        val now = System.currentTimeMillis()
        pending.add(Pending(cid, key, body, now, ref, failed = !ok, mentions = mentions, sentAt = if (ok) now else 0L, topic = topic))
        if (ok) watchAck()
        sendTick += 1
        if (ok) replyTo = null
        return ok
    }

    /** 发文件: 先上传 (显示进度), 传完再发一条带附件的消息; caption 为空时正文写 "[文件] 名字"。 */
    fun sendFile(uri: android.net.Uri, caption: String, retryOf: Pending? = null) {
        val key = retryOf?.group ?: open ?: return
        val name = runCatching { com.hengxin.aioa.ui.chat.FileTransfer.describe(context, uri).first }.getOrDefault("文件")
        val text = caption.trim().ifEmpty { "$FILE_TEXT_PREFIX$name" }
        val reply = retryOf?.reply ?: replyTo?.let { MsgRef(it.seq, it.src, plainPreview(it.text).take(REPLY_EXCERPT)) }
        val p0 = Pending(retryOf?.cid ?: UUID.randomUUID().toString(), key, text, System.currentTimeMillis(), reply, upload = uri, progress = 0f)
        retryOf?.let { pending.remove(it) }
        pending.add(p0)
        sendTick += 1
        replyTo = null
        val update = { next: Pending -> pending.indexOfFirst { it.cid == p0.cid }.takeIf { it >= 0 }?.let { pending[it] = next } }
        scope.launch {
            var last = 0f
            val r = com.hengxin.aioa.ui.chat.FileTransfer.upload(context, uri, channelOf(key)) { f ->
                // 每 2% 刷一次界面就够了
                if (f - last >= PROGRESS_STEP || f >= 1f) {
                    last = f
                    scope.launch { update(p0.copy(progress = f)) }
                }
            }
            r.onSuccess { ref ->
                val ok = socketSend(Frames.send(p0.cid, text, channelOf(key), reply?.seq, file = ref.id))
                update(p0.copy(progress = null, failed = !ok, sentAt = if (ok) System.currentTimeMillis() else 0L))
                if (ok) watchAck()
            }.onFailure { update(p0.copy(progress = null, failed = true, error = it.message)) }
        }
    }

    fun retry(p: Pending) {
        val key = p.group
        if (p.upload != null) return sendFile(p.upload, if (p.text.startsWith(FILE_TEXT_PREFIX)) "" else p.text, p)
        pending.remove(p)
        val ok = socketSend(Frames.send(p.cid, p.text, channelOf(key), p.reply?.seq, mentions = p.mentions, topic = p.topic))
        val now = System.currentTimeMillis()
        pending.add(p.copy(failed = !ok, ts = now, sentAt = if (ok) now else 0L))
        if (ok) watchAck()
    }

    // socketSend 成功只表示进了发送队列, 超时没回显就标失败
    private fun watchAck() = scope.launch { delay(SendAck.TIMEOUT_MS); pending.expire(System.currentTimeMillis()) }

    fun forward(msg: ServerFrame.Msg, target: String): Boolean =
        socketSend(Frames.send(UUID.randomUUID().toString(), msg.text, channelOf(target), fwd = msg.seq))

    /** 合并转发 (#132): 一条消息只带引用, 卡片由服务端生成。 */
    fun sendBundle(target: String, from: String, seqs: List<Long>): Boolean {
        val cid = UUID.randomUUID().toString()
        val text = BUNDLE_TEXT + from
        val ok = socketSend(Frames.send(cid, text, channelOf(target), bundle = com.hengxin.aioa.proto.BundleSend(from, seqs.sorted().take(Constants.BUNDLE_MAX))))
        if (ok && target == open) {
            val now = System.currentTimeMillis()
            pending.add(Pending(cid, target, text, now, null, sentAt = now))
            watchAck()
            sendTick += 1
        }
        return ok
    }

    private fun channelOf(key: String): String? = if (key == MessageDb.MEMO_GROUP) null else key

    /** 新消息已入库后调用: 正在看的群直接追加并标已读, 群列表重算; 墓碑替换或删掉原消息。 */
    fun onMessage(msg: ServerFrame.Msg, read: Boolean = true) {
        val key = msg.groupKey()
        msg.cid?.let { cid -> pending.removeAll { it.cid == cid } }
        if (open == key) messages.takeIn(msg)
        if (replyTo?.replacedBy(msg) == true) replyTo = null
        if (open == key && msg.deleted != MessageDb.DELETE_MODE && messages.none { it.seq == msg.seq }) {
            messages.add(msg)
            if (read) markRead(key, msg.seq)
        }
        reload()
    }

    /** 总览里看过或划掉的消息: 逐条标已读不进未读数; 某群因此读完时推进整群已读位置并同步到其它设备。 */
    fun markSeen(seqs: Collection<Long>) {
        if (seqs.isEmpty()) return
        scope.launch {
            val done = withContext(Dispatchers.IO) {
                db.markSeen(seqs).mapNotNull { key ->
                    val (unread, last) = db.groupState(key)
                    if (unread > 0 || last <= 0) return@mapNotNull null
                    db.markGroupRead(key, last)
                    key to last
                }
            }
            done.forEach { (key, last) -> directory.reportRead(key, last) }
            reload()
        }
    }

    /** 整群标已读 (左滑, 域长按): 已读位置推到最后一条并同步到其它设备。 */
    fun readAll(keys: Collection<String>) {
        if (keys.isEmpty()) return
        scope.launch {
            val done = withContext(Dispatchers.IO) {
                keys.mapNotNull { key -> db.groupState(key).second.takeIf { it > 0 }?.let { db.markGroupRead(key, it); key to it } }
            }
            done.forEach { (key, last) -> channelOf(key)?.let { directory.reportRead(it, last) } }
            reload()
        }
    }

    // 写完已读位置再重算群列表, 未读角标立刻消失
    private fun markRead(key: String, seq: Long) {
        scope.launch {
            withContext(Dispatchers.IO) { db.markGroupRead(key, seq) }
            reload()
        }
    }

    fun clearError() {
        error = null
        directory.error = null
        tags.error = null
    }

    private companion object {
        const val GET = "GET"
        const val REPLY_EXCERPT = 200
        const val BUNDLE_TEXT = "[聊天记录] "
        const val MAX_JUMP_PAGES = 5
        const val JUMP_POLL_MS = 30L
        const val OPEN_WAIT_TRIES = 40
    }
}
