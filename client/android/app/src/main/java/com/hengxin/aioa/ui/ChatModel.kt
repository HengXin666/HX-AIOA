package com.hengxin.aioa.ui

import com.hengxin.aioa.data.groupKey

import com.hengxin.aioa.net.ApiCache
import com.hengxin.aioa.proto.V1Decode
import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.hengxin.aioa.AioaApp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.data.CrashLog
import com.hengxin.aioa.data.Me
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.data.replaceLive
import com.hengxin.aioa.data.replacedBy
import com.hengxin.aioa.link.ACK_WINDOW_MS
import com.hengxin.aioa.link.AckBatch
import com.hengxin.aioa.link.LinkSocket
import com.hengxin.aioa.link.UiLink
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.ui.term.TermHub
import com.hengxin.aioa.ui.settings.PluginEvents
import com.hengxin.aioa.kit.TaskOption
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.TaskSnapshot
import com.hengxin.aioa.proto.toMsg
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID
import com.hengxin.aioa.data.NotifyRulesStore
import com.hengxin.aioa.data.alertMsg
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay

private const val CRASH_TITLE = "**上次崩溃**\n"
private const val FENCE = "```"
private const val CACHE_OVERVIEW = "overview"

// 打开界面: 先从本地库秒出历史, 再用 since=本地最大序号 只补拉增量; 后台推送全部交给 :link 进程
class ChatModel(app: Application) : AndroidViewModel(app), LinkSocket.Listener {

    val device = AioaApp.deviceId(app, Constants.DEVICE_UI)
    val messages = mutableStateListOf<ServerFrame.Msg>()
    var online by mutableStateOf(false)
        private set

    // 本次打开时的已读位置, 用于画 "以下是新消息" 分隔线, 会话内保持不变
    var dividerSeq by mutableLongStateOf(Long.MAX_VALUE)
        private set
    var loaded by mutableStateOf(false)
        private set
    var configured by mutableStateOf(ConfigStore.load(app) != null)
        private set

    private val db = MessageDb.get(app)

    @Volatile
    private var lastSeq = 0L
    // 前后台共用 :link 那一条连接 (#1301); 绑不上才用界面自己的连接
    private val socket = UiLink(app, this, LinkSocket(app, device, { lastSeq.takeIf { it > 0 } ?: db.maxSeq() }, this, forLink = true, ui = true)) { online }
    private val acks = AckBatch(ACK_WINDOW_MS, { ms, f -> viewModelScope.launch { kotlinx.coroutines.delay(ms); f() } }) { socket.send(Frames.ack(it)) }
    val metrics = MetricsState { socket.send(Frames.watch(it)) }
    val terms = TermHub(socket::send)
    val feed = FeedState(socket::send) { raw ->
        viewModelScope.launch(Dispatchers.IO) { runCatching { ApiCache.write(app, CACHE_OVERVIEW, org.json.JSONObject(raw)) } }
    }
    val spaces = SpacesState(app, viewModelScope, metrics)
    val views = com.hengxin.aioa.ui.pview.PluginViews(app, viewModelScope)
    val seen = SeenStore(app, viewModelScope)
    /** 全局急停开关 (#2491): 跟 settings 帧, 外接令牌页的开关与总览提示条读它。 */
    val pause = DispatchPauseState(app, viewModelScope)
    // 先拉一次来源列表: 聊天里按来源 id 显示最新名字要用
    val sources = SourcesState(app, viewModelScope).also { it.refresh() }
    val github = GithubState(app, viewModelScope)
    val projects = ProjectsState(app, viewModelScope).also { it.refresh() }
    val groups: ChatGroups = ChatGroups(app, viewModelScope, db, socket::send).also { g ->
        g.directory.onMetas = { g.applyReads(); notify.rebuild() }
        g.onSettings = { s ->
            spaces.tabs.apply(s)
            notify.onSettings(s)
            seen.onSettings(s)
            pause.onSettings(s)
        }
        g.onCleared = { key, upTo -> messages.removeAll { it.seq <= upTo && it.groupKey() == key } }
        // 按会话清通知 (#530, 同微信): 进哪个群撤哪个群的消息通知, 组摘要按剩下的刷新
        g.room.onEnter = { key -> viewModelScope.launch(Dispatchers.IO) { com.hengxin.aioa.link.Notifier.cancelConversation(app, key) } }
    }
    /** 提醒 (#259): 拼好判定输入写给 :link, 变了重算列表角标; 群资料第一次回调时才建 (要用 groups)。 */
    val notify: NotifyState by lazy { NotifyState(app, viewModelScope, projects, groups.directory) { groups.reload() } }

    /** 离线条上的 [设置] (#1301): 打开推送引导 (通知与电池白名单), 由 Activity 提供。 */
    var setup: (() -> Unit)? = null

    /** 打开 / 回到前台满 [Constants.OFFLINE_GRACE_MS] 后才允许显示离线条。 */
    var settled by mutableStateOf(false)
        private set
    private var settleJob: Job? = null

    fun resume() {
        com.hengxin.aioa.data.StartTrace.mark("resume")
        stopJob?.cancel()
        visible = true
        settleJob?.cancel()
        settleJob = viewModelScope.launch {
            settled = false
            delay(Constants.OFFLINE_GRACE_MS)
            settled = true
        }
        // 不再一开 App 清掉全部消息通知 (#530): 只撤正在看的那个群的 (refreshOpen → RoomSession.onEnter), 别的群的留着
        // 先绑 :link 再读库 (#1848): 协程读完库要等主线程空出来 (冷启动首次组合要几秒), 绑定排在后面在线就晚到几秒, 期间的消息只能等重读;
        // 实时帧可能比本地历史先到, 历史由 mergeHistory 按序号补在前面
        if (configured) socket.start()
        viewModelScope.launch {
            val (history, readSeq) = withContext(Dispatchers.IO) { db.recent(Constants.HISTORY_PAGE) to db.readSeq() }
            mergeHistory(history)
            if (!feed.loaded) {
                withContext(Dispatchers.IO) { ApiCache.read(getApplication(), CACHE_OVERVIEW)?.let { runCatching { V1Decode.overview(it) }.getOrNull() } }?.let(feed::restore)
            }
            if (!loaded) {
                dividerSeq = readSeq
                loaded = true
            }
            markRead()
            groups.reload()
            groups.refreshOpen()
            // 群设置与群资料回主线程要套用 (标签, 提醒, 群资料), 留在首次组合之后, 不和首屏抢主线程 (#1848)
            if (configured) {
                groups.loadSettings()
                groups.directory.load()
            }
        }
    }

    // 切走后连接多留一会儿: 短时间切回来不必重新建连, 也不会闪 "连接中"
    private var stopJob: Job? = null
    // 界面不可见时 (保留连接期间) 收到的消息只入库, 不算已读, 不弹横幅
    @Volatile
    private var visible = false

    fun pause() {
        visible = false
        groups.flushRead()
        stopJob?.cancel()
        stopJob = viewModelScope.launch {
            delay(Constants.UI_LINGER_MS)
            socket.stop()
            online = false
        }
        // 下次打开时重新计算分隔线
        loaded = false
    }

    /** 离线条上的 [重连] (S16): 立刻重新建连, 不等退避。 */
    fun reconnect() = socket.restart()

    fun onConfigSaved() {
        configured = ConfigStore.load(getApplication<Application>()) != null
        socket.restart()
    }

    /** 发一条带附件的消息 (网盘文件发到群, #154); channel 为空是备忘。 */
    fun sendFileRef(channel: String?, text: String, fileId: String): Boolean =
        socket.send(Frames.send(UUID.randomUUID().toString(), text, channel, file = fileId))

    /** 往指定的群发一句话 (插件命令 send, #176), 和聊天同一个通道。 */
    fun sendTo(channel: String, text: String): Boolean {
        val body = text.trim()
        return body.isNotEmpty() && socket.send(Frames.send(UUID.randomUUID().toString(), body, channel))
    }

    fun send(text: String): Boolean {
        val body = text.trim()
        if (body.isEmpty()) return false
        return socket.send(Frames.send(UUID.randomUUID().toString(), body))
    }

    fun answer(task: TaskSnapshot, option: TaskOption, confirm: Boolean = false) {
        val (kind, picked) = actionOf(option)
        feed.act(task.id, kind, picked, confirm)
    }

    fun isMine(msg: ServerFrame.Msg): Boolean = msg.mine

    override fun onStatus(online: Boolean) {
        this.online = online
        PushBus.status(online)
        if (online) metrics.onOnline()
        if (online) terms.onOnline() else terms.onOffline()
        if (online) github.probeIfOff()
        if (online) views.onOnline()
        if (online) groups.refreshOpen()
        if (online) CrashLog.take(getApplication())?.let { send(CRASH_TITLE + FENCE + "\n" + it + "\n" + FENCE) }
    }

    override fun onFrame(frame: ServerFrame) {
        PushBus.emit(frame)
        views.onFrame(frame)
        // 进行中的回合卡 (#22166) 与在线状态: 新连接后服务端补此刻有状态的群, 补帧宽限 3 秒 (#2403) 到点没补到的才清, 重连时卡头行不闪 已回复;
        // 临时帧只改内存里的表, 不进消息列表与库
        if (frame is ServerFrame.Welcome) {
            groups.live.resync()
            groups.presence.resync()
        }
        if (groups.live.onFrame(frame)) return
        if (metrics.onFrame(frame) || spaces.onFrame(frame) || terms.onFrame(frame)) return
        if (frame is ServerFrame.ChatSync) return groups.directory.onSync(frame.topic, frame.chat)
        if (frame is ServerFrame.Projects) return projects.onFrame(frame.frame, frame.full)
        if (frame is ServerFrame.ShareSync) return com.hengxin.aioa.ui.share.ShareState.refreshAsync(getApplication())
        if (frame is ServerFrame.ChatRead) return groups.directory.applyRead(frame.channel, frame.read)
        if (frame is ServerFrame.AgentActive) return groups.directory.setAgentActive(frame.channel, frame.keyId, frame.active)
        if (frame is ServerFrame.AgentJoined) return com.hengxin.aioa.ui.groupinfo.AgentJoins.put(frame)
        if (frame is ServerFrame.CtxBots) return com.hengxin.aioa.ui.ctx.CtxBotsPush.put(frame.channel, frame.view)
        if (frame is ServerFrame.Presence) return groups.presence.apply(frame)
        if (frame is ServerFrame.Online) return com.hengxin.aioa.ui.chat.PeopleOnline.apply(frame)
        if (frame is ServerFrame.Reacted) return com.hengxin.aioa.ui.chat.GroupReactions.onFrame(viewModelScope, getApplication(), groups, frame.frame)
        if (frame is ServerFrame.Prompts) return com.hengxin.aioa.ui.settings.PromptsState.onFrame(frame.item)
        if (frame is ServerFrame.PromptModels) return com.hengxin.aioa.ui.settings.PromptModelsState.onFrame(frame.state)
        if (frame is ServerFrame.PluginUpdate) {
            PluginEvents.bump()
            spaces.onPlugin(frame.id, frame.change)
            return if (frame.id == Constants.GITHUB_PLUGIN) github.onPlugin(frame.change) else Unit
        }
        if (frame is ServerFrame.Welcome) Me.set(getApplication(), frame.uid, frame.name)
        // 侧栏账号头的头像跟账号走 (#142): welcome 带了账号就以它为准 (没头像即清掉)
        if (frame is ServerFrame.Welcome && frame.hasUser) Me.setAvatar(getApplication(), frame.avatar)
        if (frame is ServerFrame.Welcome) PluginEvents.setCompat(frame.compat)
        // 共享邀请的角标 (#204): 连上就拉一次, 之后跟 share_sync
        if (frame is ServerFrame.Welcome) com.hengxin.aioa.ui.share.ShareState.refreshAsync(getApplication())
        if (frame is ServerFrame.Welcome && frame.resync && frame.floor > 0) groups.dropBefore(frame.floor)
        // 补拉被截断 (#531, 离线期间超过上限): 正在看的群重拉一页, 不静默缺消息; 群列表的未读以 GET /chats 基线为准 (#529)
        if (frame is ServerFrame.Welcome && frame.trunc) {
            groups.refetchOpen()
            groups.directory.refreshChats()
        }
        if (frame is ServerFrame.Settings) runCatching { org.json.JSONObject(frame.raw) }.getOrNull()?.let { groups.applySettings(it) }
        if (frame is ServerFrame.Ev) {
            sources.onEvent(frame.ev.source.id, frame.ev.title)
            github.onEvent(frame.ev.source)
        }
        // v1 的事件同时进消息列表 (压成一行), 保持消息页与旧版一致
        if (frame is ServerFrame.Ev && frame.ev.kind != Constants.KIND_METRIC) accept(frame.ev.toMsg())
        if (feed.onFrame(frame) || frame !is ServerFrame.Msg) return
        accept(frame)
    }

    /** 应用在前台时别的群来的新消息, 顶部横幅显示几秒; 正在看的群, 自己发的, 免打扰的, 补拉的旧消息不弹。 */
    var banner by mutableStateOf<ServerFrame.Msg?>(null)
    private var bannerJob: Job? = null

    private fun maybeBanner(frame: ServerFrame.Msg) {
        val key = frame.groupKey()
        if (isMine(frame) || groups.open == key || System.currentTimeMillis() - frame.ts > BANNER_FRESH_MS) return
        if (!NotifyRulesStore.get(getApplication()).alerts(frame.group, frame.alertMsg())) return
        banner = frame
        bannerJob?.cancel()
        bannerJob = viewModelScope.launch {
            delay(BANNER_SHOW_MS)
            banner = null
        }
    }

    fun openBanner() {
        val msg = banner ?: return
        banner = null
        // 定位到横幅这条 (#34479): 议题里的由 revealIn 换进议题
        groups.openAt(msg.groupKey(), msg.seq)
    }

    private fun accept(frame: ServerFrame.Msg) {
        if (visible && frame.seq > lastSeq && frame.deleted == null) maybeBanner(frame)
        // 共用连接时 :link 已经入库并确认过, 不再重复确认 (每次确认都唤醒一次服务端)
        if (!socket.shared) acks.ack(frame.seq)
        merge(listOf(frame))
        com.hengxin.aioa.data.StartTrace.mark("收到消息 ${frame.seq} ${frame.text.take(24)}")
        viewModelScope.launch(Dispatchers.IO) {
            db.insert(frame)
            if (visible) db.markRead(frame.seq)
            withContext(Dispatchers.Main) {
                groups.onMessage(frame)
                com.hengxin.aioa.data.StartTrace.mark("消息进群 ${frame.seq}")
            }
        }
    }

    // 按序号去重合并, 保持有序; 同 id 的新版本 (更新, 撤回) 替换旧的, 删除墓碑只删不加
    // 回合卡直播帧 (#1043) 沿用当前 seq: 原地换内容, 不动 lastSeq
    private fun merge(incoming: List<ServerFrame.Msg>) {
        incoming.forEach { if (it.seq <= lastSeq) messages.replaceLive(it) }
        val fresh = incoming.filter { it.seq > lastSeq }
        if (fresh.isEmpty()) return
        fresh.forEach { m -> messages.removeAll { it.replacedBy(m) } }
        messages.addAll(fresh.filter { it.deleted != MessageDb.DELETE_MODE })
        lastSeq = fresh.last().seq
    }

    // 本地历史: 比已有的新的照常合并; 比已有最早一条还旧, 且没被已有新版本替代的, 按序补到前面
    private fun mergeHistory(history: List<ServerFrame.Msg>) {
        val first = messages.firstOrNull()?.seq ?: Long.MAX_VALUE
        val older = history.filter { h -> h.seq < first && h.deleted != MessageDb.DELETE_MODE && messages.none { h.replacedBy(it) } }
        merge(history.filter { it.seq >= first })
        if (messages.isEmpty()) return merge(older)
        messages.addAll(0, older)
    }

    private fun markRead() {
        val seq = lastSeq
        viewModelScope.launch(Dispatchers.IO) { db.markRead(seq) }
    }

    override fun onCleared() {
        socket.stop()
    }

    private companion object {
        const val BANNER_SHOW_MS = 4000L
        const val BANNER_FRESH_MS = 60_000L
    }
}
