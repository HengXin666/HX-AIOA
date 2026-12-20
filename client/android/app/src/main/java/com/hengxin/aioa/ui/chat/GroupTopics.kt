package com.hengxin.aioa.ui.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.unit.Dp
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatRoomState
import com.hengxin.aioa.kit.KitOverlay
import com.hengxin.aioa.kit.KitOverlayKind
import com.hengxin.aioa.kit.kitToast
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.agents.rememberNow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// 群聊里的议题 (#833): 长按菜单两项, @ 开成议题的开关与选择态, 开议题与放进议题的弹层; 画法在 pages 的 TopicViews / TopicRoomViews

/** 议题里的参与者头像: 人按账号取, Agent 按来源 id (服务端给的 id 没带前缀的当账号 id)。 */
internal val topicFace: TopicFace = { p: TopicPerson, size: Dp ->
    val sid = if (p.agent || ':' in p.id) p.id else MentionOps.USER_PREFIX + p.id
    SenderFace(sid, p.name, size, agent = p.agent)
}

/** 群聊页里议题相关的状态与件, 每次组合由 [rememberGroupTopics] 给出。 */
internal class GroupTopics(
    private val model: ChatModel,
    private val group: String,
    private val room: ChatRoomState,
    private val gr: GroupRoom,
    private val composer: ComposerState,
    val enabled: Boolean,
) {
    private val t get() = model.groups.topics
    var creating by mutableStateOf(false)
    var choosing by mutableStateOf<ServerFrame.Msg?>(null)
    // 这条草稿里用户在选择态点了取消: 草稿发出或清空前不再自动进选择态
    var skipped by mutableStateOf(false)
    val picking: Boolean get() = t.pick?.group == group && room.picked != null

    /** 输入框里有没有点名的 Agent: 开成议题开关只在这时出现。 */
    val atAgent: Boolean get() = enabled && composer.picked.any { it.agent }

    /** 群流里能收进议题的消息: 普通群消息 (不是议题卡, 不在卡下, 没撤回, 已落库)。 */
    private fun candidates(): List<Pair<String, ServerFrame.Msg>> =
        gr.source.entries.filter { (id, m) -> id !in gr.topicSlots && m.seq > 0 && m.deleted == null && m.topic == null }.map { it.key to it.value }.sortedBy { it.second.seq }

    /** 切点 ui.chat.topic.menu 的 core: 普通群消息长按多 "拉出议题" 与 "放进议题…"。 */
    fun actions(m: ServerFrame.Msg): List<ChatAction> {
        if (!enabled || m.seq <= 0 || m.deleted != null || m.topicCard != null || m.topic != null) return emptyList()
        return listOf(
            ChatAction("messages-square", "拉出议题") { start(m.seq, false) },
            ChatAction("corner-down-right", "放进议题…") { choosing = m; scopeLoad() },
        )
    }

    private var loader: (() -> Unit)? = null
    private fun scopeLoad() = loader?.invoke()

    /** 进选择态: 起点与默认勾选取服务端 topic-anchor (引用 / 长按的那条优先), 都勾上。 */
    fun start(quote: Long?, withDraft: Boolean) {
        starter?.invoke(quote, withDraft)
    }

    private var starter: ((Long?, Boolean) -> Unit)? = null

    fun cancel() {
        room.picked = null
        t.pick = null
        skipped = true
    }

    /** 起点 = 勾上的最早一条 (勾上更早的就把起点上移); 起点之后几条, 已选几条。 */
    fun counts(): Pair<Int, Int> {
        val ids = room.picked.orEmpty()
        val all = candidates()
        val anchor = all.filter { it.first in ids }.minOfOrNull { it.second.seq } ?: t.pick?.anchor ?: 0
        return all.count { it.second.seq >= anchor } to all.count { it.first in ids }
    }

    @Composable
    fun Effects() {
        val scope = rememberCoroutineScope()
        loader = { scope.launch { t.load(group) } }
        starter = { quote, withDraft ->
            scope.launch {
                t.anchor(group, quote).onSuccess { a ->
                    val anchor = a.anchor.takeIf { it > 0 } ?: quote ?: candidates().lastOrNull()?.second?.seq ?: return@onSuccess
                    t.pick = TopicPick(group, anchor, withDraft)
                    room.picked = (a.seqs.ifEmpty { listOf(anchor) }).mapNotNullTo(HashSet()) { gr.idOfSeq(it) }
                }.onFailure { kitToast("没取到默认起点: ${it.message}", error = true) }
            }
        }
        // 开关开着 (每人每群记住) 又点名了 Agent: 进选择态; 草稿清空后取消的记号作废
        LaunchedEffect(atAgent, t.switchOn(group), skipped) { if (atAgent && t.switchOn(group) && !skipped && t.pick == null) start(room.replyTo?.let { gr.source[it.id]?.seq }, true) }
        LaunchedEffect(room) { snapshotFlow { room.draft.isBlank() }.collect { if (it) skipped = false } }
        // 起点随勾选上移; 只留能收的消息; 退出多选 (返回键) 即退出选择态
        LaunchedEffect(room) {
            snapshotFlow { room.picked }.collect { ids ->
                val p = t.pick ?: return@collect
                if (p.group != group) return@collect
                if (ids == null) { t.pick = null; return@collect }
                val ok = candidates().mapTo(HashSet()) { it.first }
                if (!ok.containsAll(ids)) room.picked = ids.filterTo(HashSet()) { it in ok }
                val first = candidates().filter { it.first in ids }.minOfOrNull { it.second.seq }
                if (first != null && first != p.anchor) t.pick = p.copy(anchor = first)
            }
        }
        LaunchedEffect(group) { t.load(group) }
    }

    /** 开议题: 收勾选的消息, 开成议题时再把 @ 那句发进去, 停在议题内页。 */
    suspend fun submit(title: String, links: List<TopicLink>) {
        val p = t.pick
        val seqs = p?.let { candidates().filter { (id) -> id in room.picked.orEmpty() }.map { it.second.seq } }
        val created = t.create(group, Topics.createBody(title, links, p?.anchor, seqs)).getOrThrow()
        if (p?.withDraft == true && room.draft.isNotBlank()) {
            model.groups.replyTo = null
            model.groups.send(room.draft, MentionOps.tokens(room.draft, composer.picked), created.id)
            composer.picked.clear()
            room.draft = ""
            room.replyTo = null
        }
        room.picked = null
        t.pick = null
        creating = false
        t.show(group, created.id)
    }

    /** 输入框上方: 有 @Agent 时的 开成议题 开关。 */
    @Composable
    fun Switch() {
        if (!atAgent || picking) return
        TopicSwitchRow(t.switchOn(group)) { v ->
            t.setSwitch(group, v)
            skipped = false
        }
    }

    @Composable
    fun Bar() {
        val (after, picked) = counts()
        TopicPickBar(after, picked, "下一步", ::cancel) { creating = true }
    }

    /** 开议题与放进议题的底部弹层。 */
    @Composable
    fun Overlays(repo: String?, candidates: List<MentionTarget>) {
        val now = rememberNow()
        if (creating) {
            val p = t.pick
            val initial = if (p?.withDraft == true) Topics.titleFrom(room.draft, MentionOps.names(candidates)) else ""
            TopicCreateSheet(if (p?.withDraft == true) "开成议题" else "拉出议题", initial, repo, if (p?.withDraft == true) "发送并开议题" else "开议题", { creating = false }, ::submit)
        }
        choosing?.let { m ->
            val scope = rememberCoroutineScope()
            KitOverlay({ choosing = null }, KitOverlayKind.Sheet) {
                TopicChooseBody(t.lists[group], now) { topic ->
                    choosing = null
                    scope.launch {
                        t.addRef(group, topic, m.seq).onSuccess {
                            kitToast("已放进 ${topic.title}", undo = { scope.launch { t.patch(group, topic.id, JSONObject().put("refs", JSONArray(topic.card.refs))) } })
                        }.onFailure { kitToast("没放进去: ${it.message}", error = true) }
                    }
                }
            }
        }
    }
}

@Composable
internal fun rememberGroupTopics(model: ChatModel, group: String, room: ChatRoomState, gr: GroupRoom, composer: ComposerState, enabled: Boolean): GroupTopics {
    val tp = remember(group, room, enabled) { GroupTopics(model, group, room, gr, composer, enabled) }
    tp.Effects()
    return tp
}

/** 开议题的底部弹层 (开成议题, 拉出议题, 列表 新议题 共用): 失败留在弹层里显示原因。 */
@Composable
internal fun TopicCreateSheet(heading: String, initial: String, repo: String?, action: String, onClose: () -> Unit, submit: suspend (String, List<TopicLink>) -> Unit) {
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf(initial) }
    var links by remember { mutableStateOf<List<TopicLink>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    KitOverlay(onClose, KitOverlayKind.Sheet) {
        TopicCreateBody(
            heading, title, { title = it.take(Topics.TITLE_MAX); error = null }, links,
            { raw -> Topics.linkOf(raw)?.let { l -> links = (links + l).distinctBy { it.url }; null } ?: "要粘贴 http(s) 链接" },
            { l -> links = links - l }, repo, action, busy, error,
        ) {
            busy = true
            scope.launch {
                try { submit(title, links) } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: Exception) { error = e.message ?: "没开成" } finally { busy = false }
            }
        }
    }
}
