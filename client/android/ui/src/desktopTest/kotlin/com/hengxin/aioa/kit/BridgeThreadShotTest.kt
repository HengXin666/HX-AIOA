package com.hengxin.aioa.kit

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.hengxin.aioa.proto.ConvMsg
import com.hengxin.aioa.proto.MsgConv
import com.hengxin.aioa.proto.ThreadMulti
import com.hengxin.aioa.ui.chat.ThreadFoldRow
import com.hengxin.hxui.*
import io.github.takahirom.roborazzi.captureRoboImage
import kotlin.test.Test

// 桥接框 (#904, 同 Web ?mock=agents&order=1): 根 (我 @ 它的那条) 与补充留在原位, 它一回合的回复收成框, 框在首条回复的位置 (缩进 + 竖线, 开合行在框里), 每条是普通消息 (长按菜单同群流), 默认只露最新一条; 排法与 App GroupRoom.sync 同 (协议 chatConvs / convFold)
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f

private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified)
private val GROK = Who("ctx:k1", "Grok", WhoKind.Agent, Color.Unspecified)
private val CODEX = Who("ctx:x1", "Codex", WhoKind.Agent, Color.Unspecified)

// 一条群消息: 显示用的气泡与协议判定的入参
private class M(val seq: Long, val who: Who, val text: String, val mentions: List<String> = emptyList(), val reply: Long? = null)

private fun msgOf(m: M, all: Map<Long, M>) = ChatMsg(
    "m${m.seq}", m.who, m.text, "20:${10 + m.seq}",
    replyTo = m.reply?.let { "m$it" }, quote = m.reply?.let { all[it] }?.let { ChatQuote(if (it.who == ME) "我" else it.who.name, it.text) },
)

private val ONE = listOf(
    M(1, LIN, "登录页改版的截图我放群文件了"),
    M(2, ME, "@Grok 帮我看下内联对话为什么不折叠", listOf(GROK.id)),
    M(3, GROK, "看了: 整轮回复被合成了一条, 卡片也没有分段。", reply = 2),
    M(4, LIN, "这个我晚点也看看"),
    M(5, LIN, "@Grok 顺便把回复者的头像也带上", listOf(GROK.id), reply = 3),
    M(6, GROK, "好, 每条都照普通消息画, 头像, 附件与长按菜单都在。", reply = 5),
)
private val MULTI = listOf(
    M(1, LIN, "登录页改版的截图我放群文件了"),
    M(2, ME, "@Grok @Codex 帮看下 #661 的截图哪里不对", listOf(GROK.id, CODEX.id)),
    M(3, GROK, "配色对比度不够, 次要文字看不清。", reply = 2),
    M(4, CODEX, "输入栏底色发灰, 占位字也淡。", reply = 2),
    M(5, GROK, "我出一版对比度调高的。"),
    M(6, LIN, "我先去吃饭"),
)

// 同 App GroupRoom.sync: 收进框的只在框里画, 框画在框锚 (首条) 的位置 (切点 ui.chat.thread.multi, ThreadMulti.block), 块头画在框里第一条露出的那条上
// gap: 块内第二个回复人起的第一条 (同 App threadGap), 上方留空, 竖线不断; rows: 显示 id -> (开合键, 块头, 能不能点)
private class Arranged(val msgs: List<ChatMsg>, val rows: Map<String, Triple<String, String, Boolean>>, val thread: Set<String>, val gap: Set<String>)

private fun arrange(list: List<M>, open: Set<String>): Arranged {
    val all = list.associateBy { it.seq }
    val b = MsgConv.chatConvs(list.map { ConvMsg(it.seq, it.seq * 60_000, it.who == ME, it.who.id, it.mentions, it.reply) }) { true }
    val out = ArrayList<ChatMsg>()
    val rows = HashMap<String, Triple<String, String, Boolean>>()
    val thread = HashSet<String>()
    val gap = HashSet<String>()
    list.filter { it.seq !in b.hidden }.forEach { m ->
        val under = b.threads[m.seq].orEmpty()
        if (under.isEmpty()) { out += msgOf(m, all); return@forEach }
        val key = ThreadMulti.key(m.seq)
        val blk = ThreadMulti.block(under, key in open)
        blk.segs.forEachIndexed { si, seg ->
            seg.seqs.forEachIndexed { i, s ->
                val x = msgOf(all.getValue(s), all)
                thread += x.id
                if (si > 0 && i == 0) gap += x.id
                if (si == 0 && i == 0) blk.line?.let { rows[x.id] = Triple(key, it, blk.toggle) }
                out += x
            }
        }
    }
    return Arranged(out, rows, thread, gap)
}

@Composable
private fun ThreadRoom(list: List<M>, opened: Set<String> = emptySet(), menu: String? = null) {
    var open by remember { mutableStateOf(opened) }
    val room = remember { ChatRoomState(ME) { "20:30" } }
    val a = remember(open) { arrange(list, open) }
    val msgs = a.msgs
    val rows = a.rows
    LaunchedEffect(msgs) { room.messages.clear(); room.messages.addAll(msgs); if (menu != null) room.menuFor = menu }
    val h = object : ChatRoomHandler {
        override suspend fun send(msg: ChatMsg) = true
        override fun avatar(who: Who): @Composable (Dp) -> Unit = { size -> KitAvatar(who.name, size, fallbackFace(who)) }
        // 同 App GroupHandler.actions 里与这条有关的几项 (复制, 选择文本, 回复由 ChatRoom 内置)
        override fun actions(msg: ChatMsg) = listOf(ChatAction("forward", "转发") {}, ChatAction("star", "收藏") {}, ChatAction("undo-2", "撤回") {}, ChatAction("trash-2", "删除", danger = true) {})
        override fun inThread(msg: ChatMsg) = msg.id in a.thread
        override fun threadGap(msg: ChatMsg) = msg.id in a.gap
        override fun before(msg: ChatMsg): (@Composable () -> Unit)? = rows[msg.id]?.let { (key, label, toggle) -> { ThreadFoldRow(label, key in open, toggle) { open = if (key in open) open - key else open + key } } }
    }
    ChatRoom(room, h, "HX-AIOA 反馈", count = 6)
}

@OptIn(ExperimentalTestApi::class)
class BridgeThreadShotTest {
    private fun shot(dark: Boolean, name: String, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit = {}, body: @Composable () -> Unit) = runDesktopComposeUiTest((W * SCALE).toInt(), (H * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (H * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE)) {
                if (dark) AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)))) { WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } } }
                else AioaTheme(Appearance(dark = false)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { body() } }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        test()
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    // 收起: 根与林的补充都在原位, Grok 的框在它首条回复的位置, 写 "展开前面 1 条" 露最新一条
    // 框里回复带引用块 (不在根正下方了): 补充在原位 + Grok 最新一条的引用里各一次; Grok 第一条收起, 只剩补充里的引用
    @Test fun 收起() = shot(true, "10-thread-fold", {
        onNodeWithText("@Grok 帮我看下内联对话为什么不折叠").assertExists()
        onAllNodesWithText("@Grok 顺便把回复者的头像也带上").assertCountEquals(2)
        onNodeWithText("展开前面 1 条").assertExists()
        onAllNodesWithText("看了: 整轮回复被合成了一条, 卡片也没有分段。").assertCountEquals(1)
    }) { ThreadRoom(ONE) }

    // 展开 + 在串里一条上长按: 菜单与群流一样 (复制, 回复, 撤回...)
    @Test fun 展开与菜单() = shot(false, "10-thread-open-menu", {
        onNodeWithText("收起").assertExists()
        onNodeWithText("撤回").assertExists()
    }) { ThreadRoom(ONE, setOf(ThreadMulti.key(3)), menu = "m6") }

    // 一条 @ 两个 Agent: 根在原位只画一次 (另一次是 Codex 回复的引用块); 各 Agent 的框在各自首条回复的位置 (#904), Grok 两条收起露最新, Codex 一条照常
    @Test fun 多艾特() = shot(true, "10-thread-multi", {
        onAllNodesWithText("@Grok @Codex 帮看下 #661 的截图哪里不对").assertCountEquals(2)
        onNodeWithText("展开前面 1 条").assertExists()
        onNodeWithText("输入栏底色发灰, 占位字也淡。").assertExists()
        onAllNodesWithText("配色对比度不够, 次要文字看不清。").assertCountEquals(0)
    }) { ThreadRoom(MULTI) }

    @Test fun 多艾特亮色() = shot(false, "10-thread-multi-light") { ThreadRoom(MULTI) }

    // 展开 Grok 的框: 两条全露, 块头写收起
    @Test fun 多艾特展开() = shot(true, "10-thread-multi-open", {
        onNodeWithText("收起").assertExists()
        onNodeWithText("配色对比度不够, 次要文字看不清。").assertExists()
    }) { ThreadRoom(MULTI, setOf(ThreadMulti.key(3))) }
}
