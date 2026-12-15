package com.hengxin.aioa.ui.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import com.hengxin.aioa.kit.KitNotice
import com.hengxin.aioa.kit.KitTag
import com.hengxin.aioa.kit.KitTagChip
import com.hengxin.aioa.kit.KitTone
import com.hengxin.aioa.kit.Sheet
import com.hengxin.aioa.kit.Spinner
import com.hengxin.aioa.proto.TurnRecord
import com.hengxin.aioa.ui.ctx.CtxApi
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.Constants
import com.hengxin.aioa.proto.FileRef
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.ProgressCards
import com.hengxin.aioa.ui.cloudagent.CaMedia
import com.hengxin.aioa.ui.cloudagent.MediaList
import com.hengxin.aioa.ui.agents.rememberNow
import org.json.JSONObject
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.kit.Aioa
import com.hengxin.aioa.kit.ChatAction
import com.hengxin.aioa.kit.ChatMsg
import com.hengxin.aioa.kit.ChatNote
import com.hengxin.aioa.kit.ChatRoomHandler
import com.hengxin.aioa.kit.HxButton
import com.hengxin.aioa.kit.HxButtonSize
import com.hengxin.aioa.kit.HxButtonVariant
import com.hengxin.aioa.kit.Text
import com.hengxin.aioa.kit.Who
import com.hengxin.aioa.kit.isMe
import com.hengxin.aioa.kit.pointerTap
import com.hengxin.aioa.link.NavCodec
import com.hengxin.aioa.link.NavRouter
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.ui.ChatGroups
import com.hengxin.aioa.ui.ChatModel
import com.hengxin.aioa.ui.FILE_TEXT_PREFIX
import com.hengxin.aioa.ui.feed.FeedBubble
import com.hengxin.aioa.ui.todo.TodoChips

private const val MUTED = 0.65f
private const val CODE_BG = 0.1f

/** 消息头像的品牌: 本群在读里查到的外接令牌按 botBrand (产品与单独展示清单), 其余 (令牌已结束, 定时巡群, 系统来源) 按名字认。 */
internal fun ctxBrand(who: Who, bot: com.hengxin.aioa.proto.CtxChatBot?, featured: com.hengxin.aioa.proto.AgentFeatured?): com.hengxin.aioa.kit.AgentBrand? =
    if (bot != null && featured != null) com.hengxin.aioa.ui.groupinfo.botBrand(bot.product, bot.kind, featured, who.name, who.id) else com.hengxin.aioa.kit.brandOf(who.name, who.id)

/** 能不能撤回: 自己的 2 分钟内, 管理员随时 (服务端再校验)。 */
fun canRecall(msg: ServerFrame.Msg, admin: Boolean, now: Long = System.currentTimeMillis()): Boolean =
    msg.seq > 0 && (admin || (msg.mine && now - msg.ts <= Constants.RECALL_WINDOW_MS))

/**
 * 群聊对 ChatRoom 动作的回应; 每次组合新建, 拿到的都是最新的群资料与回调。
 * 长按菜单 (复制, 回复由 ChatRoom 内置) 对齐旧版 (#136): 转发, 收藏, 多选, 精选, 存到网盘, 撤回, 删除。
 */
internal class GroupHandler(
    private val g: ChatGroups,
    private val gr: GroupRoom,
    private val composer: ComposerState,
    private val admin: Boolean,
    private val digests: List<Pair<String, String>>,
    private val onForward: (ServerFrame.Msg) -> Unit,
    private val onDigest: (ServerFrame.Msg) -> Unit,
    private val onRemove: (ServerFrame.Msg) -> Unit,
    private val onSaveDrive: ((ServerFrame.Msg) -> Unit)?,
    private val onFace: (Who) -> Unit,
    private val onFaceLong: (Who) -> Unit,
    private val faces: Map<String, String>,
    private val body: @Composable (ServerFrame.Msg, Color) -> Unit,
    private val extras: List<ChatAction>,
    private val onMoreMenu: () -> Unit = {},
    private val mention: (() -> Unit)? = null,
    private val unreadAbove: () -> Unit = {},
    private val agentBrand: (Who) -> com.hengxin.aioa.kit.AgentBrand? = { com.hengxin.aioa.kit.brandOf(it.name, it.id) },
    // 气泡下面一行 (#661): 自己发的 @ 的投递状态
    private val below: (ServerFrame.Msg) -> (@Composable () -> Unit)? = { null },
) : ChatRoomHandler {
    override fun after(msg: ChatMsg): (@Composable () -> Unit)? = gr.source[msg.id]?.let(below)

    override suspend fun send(msg: ChatMsg): Boolean {
        // 点 ! 重发: 认领过的待发按 cid 重发 (上传的重新上传)
        gr.cidOf(msg.id)?.let { cid -> g.pending.firstOrNull { it.cid == cid } }?.let { p ->
            g.retry(p)
            return g.pending.firstOrNull { it.cid == p.cid }?.failed != true
        }
        g.replyTo = msg.replyTo?.let { gr.source[it] }
        val tokens = MentionOps.tokens(msg.text, composer.picked)
        composer.picked.clear()
        val before = g.pending.size
        val ok = g.send(msg.text, tokens)
        if (g.pending.size > before) g.pending.lastOrNull()?.let { gr.claim(msg.id, it.cid) }
        return ok
    }

    override fun actions(msg: ChatMsg): List<ChatAction> {
        val m = gr.source[msg.id] ?: return emptyList()
        val dir = g.directory
        return buildList {
            add(ChatAction("forward", "转发") { onForward(m) })
            add(ChatAction("star", if (dir.isFavorite(m.seq)) "取消收藏" else "收藏") { dir.toggleFavorite(m) })
            add(ChatAction("list-checks", "多选") { gr.room.picked = setOf(msg.id) })
            if (digests.size == 1) add(ChatAction("sparkles", "精选") { g.forward(m, digests[0].first) })
            else if (digests.isNotEmpty()) add(ChatAction("sparkles", "精选") { onDigest(m) })
            if (m.file != null) onSaveDrive?.let { save -> add(ChatAction("hard-drive", "存到网盘") { save(m) }) }
            if (canRecall(m, admin)) add(ChatAction("undo-2", "撤回") { g.remove(m, MessageDb.RECALL_MODE) })
            add(ChatAction("trash-2", "删除", danger = true) { onRemove(m) })
        }
    }

    override fun onAvatar(who: Who) = onFace(who)
    override val onAvatarLong: ((Who) -> Unit) get() = onFaceLong
    // 切点 ui.chat.message.swipe 的 core (#689, 对标 QQ 左滑引用): 引用这条, @ 由引用即 @ 带上 (GroupRoomPage 的 replyTo 监听)
    override val onSwipe: ((ChatMsg) -> Unit) get() = { m -> if (gr.source[m.id]?.deleted == null) gr.room.replyTo = m }
    override fun onBack() { if (gr.room.picked != null) gr.room.picked = null else g.close() }
    // ⋯ 是会话菜单 (布局 v2 S03), 点标题 = 资料
    override fun onMore() = onMoreMenu()
    override fun onTitle() { if (gr.room.picked == null) g.page = com.hengxin.aioa.ui.ChatPage.SETTINGS }
    override val onMention: (() -> Unit)? get() = mention
    override fun extras(): List<ChatAction> = extras
    override fun onReachTop() = g.loadOlder()
    override fun onUnreadAbove() = unreadAbove()
    override fun onQuote(id: String) { seqOf(id)?.let(g::jumpTo) }

    // 每条都由 App 画 (#462): 自己是账号头像, 别人是主人设的图 > 成员头像 > 品牌 > 中性人形; 不落回组件库只认 id 的默认
    override fun avatar(who: Who): (@Composable (Dp) -> Unit) =
        if (who.isMe) { size: Dp -> SelfAvatar(size) }
        else { size: Dp -> SenderFace(who.id, who.name, size, avatar = faces[who.id], agent = who.kind == com.hengxin.aioa.kit.WhoKind.Agent, brand = agentBrand(who)) }

    override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? {
        gr.pendingOf[msg.id]?.let { p ->
            val note = pendingNote(p) ?: return null
            return { fg: Color ->
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(p.text, fg, 15, maxLines = Int.MAX_VALUE)
                    if (p.failed) ChatNote(note, fg) else Text(note, fg.copy(alpha = MUTED), 12)
                }
            }
        }
        val m = gr.source[msg.id] ?: return null
        return { fg: Color -> body(m, fg) }
    }
}

/**
 * 一条群消息的正文 (ChatRoom 自定义正文): 转发来源, 合并转发卡片, 推送卡片, HTML 卡片, 文件卡 + Markdown,
 * 跳转目标 "打开", 插件按钮; 待办群在下面挂这条生出来的待办 (#122)。
 */
@Composable
internal fun GroupBody(model: ChatModel, group: String, m: ServerFrame.Msg, fg: Color, atNames: List<String>, onBundle: () -> Unit, todo: Boolean) {
    val c = Aioa.colors
    val muted = fg.copy(alpha = MUTED)
    val md = MdColors(fg, muted, if (m.mine) fg else c.accent, fg.copy(alpha = CODE_BG), atNames)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        m.fwd?.let { Text("转发自 ${it.src}", muted, 12) }
        val bundle = m.bundle
        val html = m.html
        // 派活进度卡 (#636): 卡片顶替那一行文字
        val progress = m.progress?.let { runCatching { ProgressCards.parse(JSONObject(it)) }.getOrNull() }
        // 聚合卡片 (#685): 正文只留标题那一行 (摘要里的正文与附件说法给通知与列表), 下面按顺序画卡片, 同 Web MessageItem;
        // 回合卡 (#687, 带 face) 自己是一张卡, 不写标题行, 不套气泡 (GroupRoom 的 bare), 字色按卡面
        // 回调前因动态开张的回合卡 (#712) 还没有部件, 有 face 照画
        val card = m.card?.let { runCatching { MsgCards.parse(JSONObject(it)) }.getOrNull() }?.takeIf { it.parts.isNotEmpty() || it.face != null }
        var record by remember(m.seq) { mutableStateOf<Long?>(null) }
        when {
            progress != null -> ProgressCardView(progress, rememberNow())
            card != null -> {
                val turn = card.face != null
                val cardFg = if (turn) c.text else fg
                val cardMd = if (turn) MdColors(c.text, c.textSecondary, c.accent, c.text.copy(alpha = CODE_BG), atNames) else md
                if (!turn) MarkdownText(m.text.substringBefore('\n'), md)
                MsgCardView(
                    card, cardFg, { MarkdownText(it, cardMd) }, { list -> MediaList(list.map { CaMedia(it.kind, it.name, it.url, it.mime, it.size) }) },
                    file = { f -> FileCard(FileRef(f.id, f.name, f.size, f.mime), cardFg) },
                    bitmap = { x -> x.file?.let { f -> cardBitmap(FileRef(f.id, f.name, f.size, f.mime)) } },
                    onRecord = card.face?.src?.let { src -> { record = src } },
                )
                record?.let { TurnRecordSheet(group, it) { record = null } }
            }
            bundle != null -> Box(Modifier.pointerTap(onBundle)) { BundleCard(bundle) }
            m.feed != null -> { FeedBubble(m, group) {}; m.acts?.let { NoticeActs(it) } }
            html != null -> HtmlCard(html)
            else -> {
                m.file?.let { FileCard(it, fg) }
                // 只发文件时正文就是 "[文件] 名字", 有文件卡就不重复
                if (m.file == null || !m.text.startsWith(FILE_TEXT_PREFIX)) MarkdownText(m.text, md)
                // 提醒直达: 消息带跳转目标 (data.open 或站内 data.url) 就给 "打开"
                m.nav?.let { n -> HxButton("打开", { NavRouter.open(NavCodec.parse(n)) }, variant = HxButtonVariant.Outline, size = HxButtonSize.Sm, icon = "external-link") }
                m.acts?.let { NoticeActs(it) }
            }
        }
        if (todo) TodoChips(model.spaces, group, m.seq, m.mine) { seq -> model.groups.jumpTo(seq) }
    }
}

/** 回合卡宫格里一张群图的缩略位图 (小图自动下载, 同聊天里的缩略图)。 */
@Composable
private fun cardBitmap(f: FileRef): ImageBitmap? {
    val context = LocalContext.current.applicationContext
    val b by produceState<ImageBitmap?>(null, f.id) { value = imageOf(context, f, THUMB_PX, autoImage(f)) }
    return b
}

private val RECORD_MAX_H = 560.dp

/** 执行记录 (#712, 同 Web TurnRecordView): 网关里这个对话的完整记录, 这一回合标出; 能 @ 它的群成员与接入人可看, 服务端判 (切点 agent.turn.record)。 */
@Composable
internal fun TurnRecordSheet(channel: String, seq: Long, close: () -> Unit) {
    val c = Aioa.colors
    val context = LocalContext.current
    val now = rememberNow()
    val rec by produceState<Result<TurnRecord>?>(null, channel, seq) { value = CtxApi(context).turnRecord(channel, seq) }
    Sheet(close) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp).heightIn(max = RECORD_MAX_H).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(MsgCards.RECORD, c.text, 17)
            val r = rec
            when {
                r == null -> Spinner(16.dp, c.textSecondary)
                r.isFailure -> KitNotice(r.exceptionOrNull()?.message.orEmpty(), KitTone.Danger)
                r.getOrThrow().items.isEmpty() -> KitNotice(r.getOrThrow().note ?: MsgCards.RECORD_NONE, KitTone.Primary)
                else -> {
                    val t = r.getOrThrow()
                    t.items.forEach {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(if (it.user) t.owner.ifEmpty { MsgCards.RECORD_OWNER } else t.agent, c.text, 13)
                                if (it.at > 0) Text(MsgCards.timeText(it.at, now), c.textSecondary, 12)
                                if (it.mine) KitTagChip(KitTag(MsgCards.RECORD_TURN, KitTone.Primary), c.accent)
                            }
                            if (it.text.isNotBlank()) Text(it.text, c.text, 14, maxLines = Int.MAX_VALUE)
                            it.steps.forEach { s -> Text("${s.name}${s.summary?.let { x -> " · $x" } ?: ""}", c.textSecondary, 12) }
                            it.live?.let { l -> Text(l, c.accent, 12) }
                        }
                    }
                }
            }
        }
    }
}
