package com.hengxin.aioa.ui

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.groupKey
import com.hengxin.aioa.data.replacedBy
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.chat.ChatDirectory
import com.hengxin.aioa.ui.chat.ChatHistory
import com.hengxin.aioa.ui.chat.GroupRoom
import com.hengxin.aioa.ui.chat.LiveTurnState
import com.hengxin.aioa.ui.chat.OpenRead
import com.hengxin.aioa.ui.chat.pageUnread
import com.hengxin.aioa.ui.chat.takeIn
import com.hengxin.aioa.proto.ChatRules
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * 正在看的那个群 (#528): 打开 / 关闭, 先读本机库再向云端翻页, 已读位置, 撤回与只删本机, 引用与跳转
 * 列表角标在 ConvList, 待发与重试在 ChatSender
 * 已读 (#530, 同 Web): 上屏才算 (seen), 本机立刻生效, READ_FLUSH_MS 内的多次前进合并成一次上报; 打开群不再全读, 也不等关群才同步
 */
class RoomSession(
    context: Context,
    private val scope: CoroutineScope,
    private val db: MessageDb,
    private val directory: ChatDirectory,
    private val live: LiveTurnState,
    private val list: ConvList,
) {
    var open by mutableStateOf<String?>(null)
        private set
    var page by mutableStateOf(ChatPage.CHAT)
    val messages = mutableStateListOf<ServerFrame.Msg>()
    var replyTo by mutableStateOf<ServerFrame.Msg?>(null)
    var hasMore by mutableStateOf(false)
        private set
    var jump by mutableStateOf<Long?>(null)
    /** 这次打开前的已读位置与本地未读数 (#399): 会话停在第一条未读; 打开时要定位到别的消息 (openAt) 时 deep */
    var opened by mutableStateOf<OpenRead?>(null)
        private set
    private var deep = false
    var error by mutableStateOf<String?>(null)
    var loadingOlder = false
        private set
    private var cloudEnd = false
    internal val history = ChatHistory(context)
    // 第几次打开群: 消息列表的保存状态按次区分, 重新进群从最新一条开始
    var visit = 0
        private set
    // 这次打开的群流会话状态 (#1088): 离开群流页 (进议题, 群设置) 时页面拆掉, 它留着, 回来接着用
    private var stream: Pair<Int, GroupRoom>? = null
    // 这次打开读到的位置 (只前进) 与还没报给服务端的那次前进
    private var readHere = 0L
    private var readJob: Job? = null
    /** 进群时撤掉这个群的消息通知 (#530 按会话清, 不再一开 App 清全部); ChatModel 接到 Notifier */
    var onEnter: (String) -> Unit = {}

    internal fun streamOf(visit: Int, make: () -> GroupRoom): GroupRoom =
        stream?.takeIf { it.first == visit }?.second ?: make().also { stream = visit to it }

    fun openGroup(key: String) {
        if (open == key) return
        flushRead()
        visit += 1
        open = key
        page = ChatPage.CHAT
        replyTo = null
        messages.clear()
        hasMore = false
        cloudEnd = false
        opened = null
        deep = false
        readHere = maxOf(directory.metas[key]?.read ?: 0L, 0L)
        onEnter(key)
        fromDb(key, first = true)
        live.load(key)
    }

    /** openAt 要定位到某条时: 不停在第一条未读 */
    fun markDeep() {
        deep = true
    }

    /** 回到前台时重读正在看的群: 后台期间 :link 进程收进库的消息, 界面连接不会再补发 */
    fun refreshOpen() {
        open?.let { onEnter(it); fromDb(it, first = false); live.load(it) }
    }

    private fun fromDb(key: String, first: Boolean) = scope.launch {
        // 已读位置要在下面标已读之前取: 本机与其它设备 (群资料) 读到的较大者
        val synced = directory.metas[key]?.read ?: 0L
        val (rows, at) = withContext(Dispatchers.IO) {
            db.inGroup(key, Constants.HISTORY_PAGE) to if (first) maxOf(db.groupRead(key), synced).let { it to db.unreadAfter(key, it) } else null
        }
        if (open != key) return@launch
        // 本地不满一页也允许继续上翻, 由云端补
        if (first) hasMore = true
        at?.let { (read, total) -> opened = OpenRead(read, total, deep); readHere = maxOf(readHere, read) }
        // 未读开头不在本页: 页前条数以服务端为准 (本机库可能缺装机前的消息)
        if (at != null && (rows.firstOrNull()?.seq ?: 0L) > at.first) launch {
            val n = withContext(Dispatchers.IO) { pageUnread(history, key, rows, at.first) } ?: return@launch
            if (open == key) opened = opened?.takeIf { it.read == at.first }?.copy(total = n)
        }
        // 读库期间可能已有新消息追加进来, 合并去重; 已加载的更早几页保留
        val merged = (rows + messages).distinctBy { it.seq }.sortedBy { it.seq }
        if (merged.size != messages.size) {
            messages.clear()
            messages.addAll(merged)
        }
        if (first && rows.size < Constants.HISTORY_PAGE) loadOlder()
    }

    /** 上滑到顶时向前翻一页群流 (#1326, OLDER_PAGE 条): 先读本地库, 本地不够一页再向云端只要群流并落库 */
    /** 往前取 limit 条 (平时一页; 定位原消息时按 MsgReveal.limit 一次取到目标, #2126) */
    fun loadOlder(limit: Int = Constants.OLDER_PAGE, refetched: (List<ServerFrame.Msg>) -> List<ServerFrame.Msg> = { it }) {
        val key = open ?: return
        val first = messages.firstOrNull()?.seq ?: Long.MAX_VALUE
        if (loadingOlder || !hasMore) return
        loadingOlder = true
        scope.launch {
            val got = withContext(Dispatchers.IO) {
                val local = db.inStream(key, limit, first)
                if (local.size >= limit) return@withContext local
                val remote = history.before(key, local.firstOrNull()?.seq ?: first, limit - local.size)
                remote.forEach { db.insert(it) }
                // 云端也翻到头了才算没有更多
                cloudEnd = remote.size < limit - local.size
                remote.filter { it.deleted != MessageDb.DELETE_MODE && !db.isHidden(it.seq) } + local
            }
            if (open == key) {
                messages.addAll(0, refetched(got).filter { m -> messages.none { it.seq == m.seq } })
                hasMore = !cloudEnd || got.size >= limit
            }
            loadingOlder = false
        }
    }

    /** 只删本机这条 (#139): 不发服务端, 群里别人照样能看到; 之后翻页或补拉也不再显示 */
    fun hideLocal(msg: ServerFrame.Msg) {
        messages.removeAll { it.seq == msg.seq }
        if (replyTo?.seq == msg.seq) replyTo = null
        scope.launch {
            withContext(Dispatchers.IO) { db.hideLocal(msg.seq) }
            list.reload()
        }
    }

    /**
     * 重连时服务端补拉被截断 (#531 welcome.trunc, 离线期间超过补拉上限): 正在看的群向云端重拉最新一页群流并落库,
     * 屏上换成这一页 (不留中间的空洞), 更早的照常上滑翻页补
     */
    fun refetchOpen() {
        val key = open ?: return
        scope.launch {
            val got = withContext(Dispatchers.IO) { history.before(key, LATEST, Constants.HISTORY_PAGE).onEach { db.insert(it) } }
            if (open != key || got.isEmpty()) return@launch
            messages.clear()
            hasMore = true
            cloudEnd = false
            fromDb(key, first = false)
            list.reload()
        }
    }

    /** 服务端说本机断线太久: 丢掉 floor 之前的本地缓存, 正在看的群重读 */
    fun dropBefore(floor: Long) {
        scope.launch {
            withContext(Dispatchers.IO) { db.dropBefore(floor) }
            open?.let { key -> messages.removeAll { it.seq < floor }; fromDb(key, first = false) }
            list.reload()
        }
    }

    /** 往前翻页直到已读位置之后的第一条在本地 (或翻完), 最多 pages 页 */
    suspend fun reach(read: Long, pages: Int, older: () -> Unit) {
        var tries = 0
        while (hasMore && (messages.firstOrNull()?.seq ?: Long.MAX_VALUE) > read && tries++ < pages) {
            older()
            while (loadingOlder) delay(POLL_MS)
        }
    }

    /** 某个群被清空到 upTo: 正在看的删掉这些行 */
    fun cleared(key: String, upTo: Long) {
        if (open == key) messages.removeAll { it.seq <= upTo }
    }

    fun close() {
        flushRead()
        open = null
        stream = null
        page = ChatPage.CHAT
        replyTo = null
        messages.clear()
    }

    /**
     * 上屏即读 (#530, 协议 readAfterView): 屏上看得见的最新一条是 seq; 已读只前进, 本机库与列表角标立刻跟上,
     * 上报服务端合并 READ_FLUSH_MS (1 秒) 内的多次前进
     */
    fun seen(seq: Long) {
        val key = open ?: return
        val top = ChatRules.readAfterView(readHere, listOf(seq))
        if (top <= readHere) return
        readHere = top
        list.markRead(key, top)
        readJob?.cancel()
        readJob = scope.launch {
            delay(ChatRules.READ_FLUSH_MS)
            readJob = null
            ConvList.channelOf(key)?.let { directory.reportRead(it, top) }
        }
    }

    /** 切到后台, 换群, 关群时: 还在合并窗口里的那次已读马上报, 不丢 */
    fun flushRead() {
        val key = open ?: return
        val job = readJob ?: return
        job.cancel()
        readJob = null
        ConvList.channelOf(key)?.let { directory.reportRead(it, readHere) }
    }

    /** 新消息已入库后: 正在看的群直接追加 (算不算已读看它上没上屏, seen); 墓碑替换或删掉原消息 */
    fun onMessage(msg: ServerFrame.Msg) {
        val key = msg.groupKey()
        if (open == key) messages.takeIn(msg)
        if (replyTo?.replacedBy(msg) == true) replyTo = null
        if (open == key && msg.deleted != MessageDb.DELETE_MODE && messages.none { it.seq == msg.seq }) {
            messages.add(msg)
        }
    }

    private companion object {
        const val POLL_MS = 30L
        // 取最新一页: before 给最大安全整数 (服务端按 Number.MAX_SAFE_INTEGER 夹住)
        const val LATEST = 9_007_199_254_740_991L
    }
}
