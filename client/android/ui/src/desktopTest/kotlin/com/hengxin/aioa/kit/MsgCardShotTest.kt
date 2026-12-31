package com.hengxin.aioa.kit

import com.hengxin.hxui.*
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.toComposeImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hengxin.aioa.proto.CtxWork
import com.hengxin.aioa.proto.MsgCard
import com.hengxin.aioa.proto.MsgCardStep
import com.hengxin.aioa.proto.PresenceLine
import com.hengxin.aioa.proto.MsgCardTail
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCardTimes
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.assertCountEquals
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import com.hengxin.aioa.proto.MsgCardFile
import com.hengxin.aioa.proto.MsgCardMedia
import com.hengxin.aioa.proto.MsgCards
import com.hengxin.aioa.proto.fileSizeText
import com.hengxin.aioa.ui.chat.MsgCardView
import io.github.takahirom.roborazzi.captureRoboImage
import org.json.JSONArray
import java.io.File
import kotlin.test.Test

// 聚合卡片 (#685) 在群聊里: 云 Agent 一轮回复 (正文, 折叠的操作, 图片与文件) 与正在回复的卡片; 412x915 dp 2 倍, 暗色铺内置壁纸, 亮色对照; 卡片取协议样例
private const val W = 412
private const val H = 915
private const val SCALE = 2f
private const val OUT = "build/outputs/roborazzi/chat"
private const val SETTLE_MS = 1600L
private const val WALL_DIM = 0.35f
private const val THUMB_MAX = 220
private const val FX_DIR = "../../../protocol/fixtures/msg-card"
private const val TEXT_SP = 15
private const val TINT_ALPHA = 0.1f
private const val TURN_H = 1000
private const val TURN_DONE_H = 2100

private class Fx(val title: String, val card: MsgCard)
// 服务端标了 fold 的长正文 (#30230): 非回合的聚合卡默认收起, 同 Web Part 的 FoldText
private val LONG_MD = (1..14).joinToString("\n") { "第 $it 条: 橘猫多半亲人, 爱吃, 好奇心重, 喜欢晒太阳。" }
private val FX: Map<String, Fx> = JSONArray(File("$FX_DIR/cards.json").readText()).let { a ->
    (0 until a.length()).associate { i -> a.getJSONObject(i).let { it.getString("name") to Fx(it.getString("title"), MsgCards.parse(it.getJSONObject("card"))!!) } }
} + ("long" to Fx("Hark 回复了 \"橘猫的性格\"", MsgCard("done", listOf(MsgCardPart.Md(LONG_MD, fold = true)))))
// 样例图片: 卡片里的图片地址都指这一张
private val CAT: ImageBitmap = org.jetbrains.skia.Image.makeFromEncoded(File("$FX_DIR/orange-cat.png").readBytes()).toComposeImageBitmap()

private val LIN = Who("lin", "林", WhoKind.Person, Color.Unspecified, role = "群主")
private val HARK = Who("hark", "Hark", WhoKind.Agent, Color.Unspecified, role = "云 Agent")
private val ME = Who("me", "HX", WhoKind.Me, Color.Unspecified)
private val MSGS = listOf(
    ChatMsg("m1", ME, "@Hark 画一只猫, 顺便查下橘猫的性格", "15:30", divider = "今天 15:30"),
    ChatMsg("m2", HARK, "卡片", "15:31"),
    ChatMsg("m3", LIN, "@Hark 对比一下三家云的价格", "15:33"),
    ChatMsg("m4", HARK, "卡片", "15:34"),
)
private val CARD_OF = mapOf("m2" to "done", "m4" to "going")
// 分段卡片 (#861): 一段对话, 默认只露最新一段
private val CONV_MSGS = listOf(ChatMsg("c1", HARK, "卡片", "15:31", divider = "今天 15:31"))
private val CONV_OF = mapOf("c1" to "conv")
private val SEG_AVATAR = 24.dp

// 桥接回合 (#687, #15364): 群里 @ 桥接的 Hark 后转回的话, 样例 turns.json (协议 turnApply 的输出); 和别的发言一样画在气泡里, 引用块在气泡里 (只留发起人), 状态与执行记录在正文下方一行
// 样例的时间是一次真实回合 (秒级); 截图搬到同一个钟 TURN_NOW 附近并拉开 TURN_STRETCH 倍, 消息头, 卡里每段, 弹层时间一致 (同 Web dev-harness &turn):
// 卡开张 = 消息时间, 已完成 40 分钟前, 出错 20 分钟前, 工作中 8.5 分钟前 (动态落在 "刚刚", 每段 "N 分钟前")
private const val TURN_STRETCH = 6
private val TURN_STAMPS = setOf("at", "upd", "liveAt")
private val TURN_AGO = mapOf("done" to 40.0, "error" to 20.0, "going" to 8.5, "tailed" to 8.5)
private const val MIN_MS = 60_000L
private val ZONE: ZoneId = ZoneId.systemDefault()
private val TURN_NOW: Long = ZonedDateTime.of(2026, 12, 15, 15, 40, 0, 0, ZONE).toInstant().toEpochMilli()
private fun hm(at: Long) = Instant.ofEpochMilli(at).atZone(ZONE).let { "%02d:%02d".format(it.hour, it.minute) }
private fun turnOpen(name: String) = TURN_NOW - (TURN_AGO.getValue(name) * MIN_MS).toLong()
private fun shift(v: Any?, base: Long, open: Long): Any? = when (v) {
    is JSONObject -> JSONObject().also { o -> v.keys().forEach { k -> val x = v.get(k); o.put(k, if (k in TURN_STAMPS && x is Number) open + (x.toLong() - base) * TURN_STRETCH else shift(x, base, open)) } }
    is JSONArray -> JSONArray().also { a -> (0 until v.length()).forEach { a.put(shift(v.get(it), base, open)) } }
    else -> v
}
private val TURNS: Map<String, MsgCard> = JSONArray(File("$FX_DIR/turns.json").readText()).let { a ->
    (0 until a.length()).associate { i ->
        a.getJSONObject(i).let { it.getString("name") to it.getJSONObject("card") }.let { (name, card) ->
            name to MsgCards.parse(shift(card, card.getJSONObject("face").getLong("at"), turnOpen(name)) as JSONObject)!!
        }
    }
}
private val TURN_ASK = TURNS.getValue("done").face!!.title
// 卡尾小字 (#1835): 原来单发的通知并进卡尾, 时间与工作中那张卡同一个钟
private val TAILED = TURNS + ("tailed" to TURNS.getValue("going").copy(tail = listOf(MsgCardTail(TURN_NOW - 3 * MIN_MS, "已回复 \"首页调研\"", "success"), MsgCardTail(TURN_NOW - MIN_MS / 2, "收到补充, 继续做", "info"))))
// 工作中时输入框上方的工作轨 (#712, 同 App GroupRoomPage 的 workRail): 协议 agentWorkRail 的安卓版 PresenceLine.rail
private val HARK_SID = "ctx:ctx_hark"
private fun workRail(live: String?): ChatRail? = PresenceLine.rail(listOf(HARK_SID to "Hark"), mapOf(HARK_SID to CtxWork(CtxWork.WORKING, live = live)), TURN_NOW)
    .takeIf { it.isNotEmpty() }?.let { w -> ChatRail(w.map { Who(it.id, it.name, WhoKind.Agent, Color.Unspecified) }, w.joinToString(" · ") { it.text }, w.first().id) }

// App 里群文件是 FileCard (图片缩略 / 文件行); 截图照它的排法画, 图片用样例那张, 大小用两端同一套写法
@Composable
private fun GroupFile(f: MsgCardFile) {
    val c = Aioa.colors
    if (f.mime.startsWith("image/")) Image(CAT, f.name, Modifier.widthIn(max = THUMB_MAX.dp).heightIn(max = THUMB_MAX.dp).clip(RoundedCornerShape(HxUi.Radius.md)), contentScale = ContentScale.Fit)
    else KitRowGroup { KitRow(f.name, fileSizeText(f.size), lead = { Icon("file", c.textSecondary, 18.dp) }, end = { Icon("download", c.textSecondary, 16.dp) }) }
}

// 群里先有一条人说的话 (林), 再是我 @Hark 的那句, 后面是回合卡: 卡总画头像与名字, 引用 (回复 HX) 在卡顶, 卡尾一块写 状态 · 此刻在做什么 · 时间 与并进来的通知 (#1835);
// 时间都取同一个钟 (消息头 = 卡开张, @ 早半分钟); 工作中时输入框上方是工作轨
@Composable
private fun TurnRoom(cards: List<String>, rail: ChatRail? = null, turns: Map<String, MsgCard> = TURNS, above: (ChatMsg) -> (@Composable () -> Unit)? = { null }, ask: String = "@Hark $TURN_ASK", folded: Boolean = false, onConv: ((com.hengxin.aioa.proto.MsgCardConv, com.hengxin.aioa.proto.MsgCardFace) -> Unit)? = null) {
    val first = turnOpen(cards.first())
    val room = remember {
        ChatRoomState(ME) { hm(TURN_NOW) }.apply {
            append(ChatMsg("t-lin", LIN, "NAS 首页先调研一下再定稿", hm(first - 2 * MIN_MS), divider = "今天 ${hm(first - 2 * MIN_MS)}"), animate = false)
            // 收进回合卡卡顶 (#28146) 时那条不在群流里, 卡的引用照兜底画整句 (同 App GroupRoom.askQuote)
            if (!folded) append(ChatMsg("t0", ME, ask, hm(first - MIN_MS / 2)), animate = false)
            cards.forEach { append(ChatMsg("t-$it", HARK, "回合卡", hm(turnOpen(it)), replyTo = "t0", quote = ChatQuote(if (folded) "HX ${hm(first - MIN_MS / 2)} · $ASK_FOLDED" else "HX", ask, whole = folded)), animate = false) }
            names = true; subtitle = "3 人在线"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun before(msg: ChatMsg): (@Composable () -> Unit)? = above(msg)
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = turns[msg.id.removePrefix("t-")]?.let { card ->
                { fg: Color ->
                    MsgCardView(card, fg, { Md(it, fg) }, { Media(it) }, file = { GroupFile(it) }, bitmap = { m -> CAT.takeIf { m.file != null } }, now = TURN_NOW, insAvatar = { _, n -> KitAvatar(n, SEG_AVATAR, Face.Person(null)) }, onConv = onConv)
                }
            }
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 3, composerTop = { rail?.let { ChatWorkRail(it, {}) } })
}

// 我那条收进回合卡 (#28146): 收不收由协议 chatConvs 定 (只 @ 一个 Agent 才收, 多 @ 留气泡)
private const val ASK_FOLDED = "收进回合卡"
private const val GROK_SID = "ctx:ctx_grok"
private fun askFolded(mentions: List<String>): Boolean =
    com.hengxin.aioa.proto.MsgConv.chatConvs(listOf(com.hengxin.aioa.proto.ConvMsg(1, 0, true, "user:me", mentions), com.hengxin.aioa.proto.ConvMsg(2, 1, false, HARK_SID, replySeq = 1, turn = true))) { true }.asks[2] == 1L

// 引用照普通回复画在气泡里 (#15364): @ 那句在原消息和引用里各一次
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
private fun androidx.compose.ui.test.DesktopComposeUiTest.quoteShown() = kotlin.test.assertTrue(onAllNodesWithText("@Hark", substring = true).fetchSemanticsNodes().size >= 2, "引用块在气泡里")

// 中途补充 (#805 #827): 工作中那张卡里主人补了一句, 靠右画成自己发言的气泡, 头行 "HX 补充 N 分钟前" 右对齐
private const val INSERT_TEXT = "顺便把 Unraid 的 Docker 页也截一张"
private val INSERTED: Map<String, MsgCard> = TURNS.getValue("going").let { c ->
    val ins = MsgCardPart.Note(false, INSERT_TEXT, MsgCardTimes(TURN_NOW - 5 * MIN_MS), ins = 42, by = "HX")
    mapOf("going" to c.copy(parts = c.parts.take(1) + ins + c.parts.drop(1)))
}

@Composable
private fun Md(text: String, fg: Color) = LiuliText(text, TextStyle(color = fg, fontSize = TEXT_SP.sp), fg, Aioa.colors.accent, fg.copy(alpha = TINT_ALPHA))

// App 里这一格是云 Agent 的 MediaList (图片缩略 + 文件行); 截图照它的排法画, 图片用样例那张
@Composable
private fun Media(list: List<MsgCardMedia>) = Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
    val c = Aioa.colors
    list.filter { it.image }.forEach {
        Image(CAT, it.name, Modifier.widthIn(max = THUMB_MAX.dp).heightIn(max = THUMB_MAX.dp).clip(RoundedCornerShape(HxUi.Radius.md)), contentScale = ContentScale.Fit)
    }
    val files = list.filterNot { it.image }
    if (files.isNotEmpty()) KitRowGroup {
        files.forEach { f ->
            KitRow(f.name ?: "文件", listOfNotNull(f.mime, f.size?.let { "${it / 1024} KB" }).joinToString(" · "), lead = { Icon("file", c.textSecondary, 18.dp) }, end = { Icon("download", c.textSecondary, 16.dp) })
        }
    }
}

@Composable
private fun CardRoom(msgs: List<ChatMsg> = MSGS, cardOf: Map<String, String> = CARD_OF) {
    val room = remember { ChatRoomState(ME) { "15:36" }.apply { msgs.forEach { append(it, animate = false) }; names = true; subtitle = "3 人在线" } }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = cardOf[msg.id]?.let { k ->
                { fg: Color ->
                    val fx = FX.getValue(k)
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Md(fx.title, fg)
                        MsgCardView(
                            fx.card, fg, { Md(it, fg) }, { Media(it) },
                            segAvatar = { g -> KitAvatar(g.who ?: "", SEG_AVATAR, fallbackFace(if (g.user) ME else HARK)) },
                            segTime = { "15:3${(it / 60_000 % 10)}" },
                        )
                    }
                }
            }
        }
    }
    ChatRoom(room, handler, "AIOA 开发群", count = 3)
}

@OptIn(ExperimentalTestApi::class)
class MsgCardShotTest {
    // look: 这组原有截图看默认的 QQ 排法 (琉璃气泡, #803), Multica 排法另出 11-turn-*-multica
    private fun shot(dark: Boolean, name: String, room: @Composable () -> Unit = { CardRoom() }, h: Int = H, look: ChatLook = ChatLook.DEFAULT, test: androidx.compose.ui.test.DesktopComposeUiTest.() -> Unit = {}) = runDesktopComposeUiTest((W * SCALE).toInt(), (h * SCALE).toInt()) {
        val wall = liuliDefaultWallpaper((W * SCALE).toInt(), (h * SCALE).toInt())
        setContent {
            CompositionLocalProvider(LocalDensity provides Density(SCALE), LocalReduceMotion provides true) {
                if (dark) {
                    AioaTheme(Appearance(dark = true, liuli = liuliPalette(liuliSource(wall)), chat = look)) {
                        WallpaperHost(Wallpaper(wall, WALL_DIM, 0.dp)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { room() } }
                    }
                } else {
                    AioaTheme(Appearance(dark = false, chat = look)) { Box(Modifier.fillMaxSize().background(Aioa.colors.page)) { room() } }
                }
            }
        }
        mainClock.advanceTimeBy(SETTLE_MS)
        test()
        mainClock.advanceTimeBy(SETTLE_MS)
        onRoot().captureRoboImage("$OUT/$name.png")
    }

    // 暗色点开第一张卡片的操作组, 看到每一步; 每一步的摘要默认收起 (#30230, 同 Web ToolCall), 只露 名字 + 状态
    @Test fun 聚合卡片_暗色() = shot(true, "10-card-dark") {
        onNodeWithText("3 步操作").performClick()
        onNodeWithText("web_search", substring = true).assertExists()
        onAllNodesWithText("橘猫 性格 · 5 条结果").assertCountEquals(0)
        onNodeWithText("1 步进行中").assertExists()
    }

    // 点一步展开它的摘要, 再点收起
    @Test fun 聚合卡片_工具摘要展开_暗色() = shot(true, "10-card-tool-open-dark") {
        onNodeWithText("3 步操作").performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("web_search").performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText("橘猫 性格 · 5 条结果").assertExists()
        onAllNodesWithText("1 张图").assertCountEquals(0)
    }

    // Multica 排法 (Web 默认) 下同一张卡点开操作组: 工具调用卡与 QQ 排法一样默认收起 (#30230)
    @Test fun 聚合卡片_Multica_暗色() = shot(true, "10-card-multica-dark", look = ChatLook.Multica) {
        onNodeWithText("3 步操作").performClick()
        onNodeWithText("web_search", substring = true).assertExists()
        onAllNodesWithText("橘猫 性格 · 5 条结果").assertCountEquals(0)
    }

    @Test fun 聚合卡片_长正文收起_暗色() = shot(true, "10-card-long-dark", { CardRoom(listOf(ChatMsg("l1", HARK, "卡片", "15:31", divider = "今天 15:31")), mapOf("l1" to "long")) }) {
        onNodeWithText(MsgCards.FOLD_OPEN).assertExists()
    }

    @Test fun 聚合卡片_长正文展开_暗色() = shot(true, "10-card-long-open-dark", { CardRoom(listOf(ChatMsg("l1", HARK, "卡片", "15:31", divider = "今天 15:31")), mapOf("l1" to "long")) }) {
        onNodeWithText(MsgCards.FOLD_OPEN).performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText(MsgCards.FOLD_CLOSE).assertExists()
    }

    @Test fun 聚合卡片_亮色() = shot(false, "10-card-light") {
        onNodeWithText("橘猫资料.pdf").assertExists()
    }

    // 回合卡截图画布加高, 整张卡 (头像名字, 引用, 卡头, 正文, 宫格, 小事实) 都在图里, 不从中段截起
    // 工作中: 首段, 两张带说明的图聚成宫格 (一张已存成群文件, 一张还在取)
    // 卡尾一块 (#1835, 两端同位置): 状态词, 此刻在做什么 (转圈), 时间 "刚刚"; 没有执行记录; 输入框上方工作轨写 "Hark: 正在执行 generate_image"
    @Test fun 回合卡_进行中_暗色() = shot(true, "11-turn-going-dark", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live)) }, TURN_H) {
        onNodeWithText("工作中").assertExists()
        onNodeWithText(MsgCards.MEDIA_WAIT).assertExists()
        quoteShown()
        onNodeWithText("执行记录").assertDoesNotExist()
        onNodeWithText(MsgCards.JUST).assertExists()
        onNodeWithText("Hark: 正在执行 generate_image").assertExists()
    }

    // 卡尾小字 (#1835): 已回复 / 收到补充 续在卡尾, 前面是时间, 不再单发一条
    @Test fun 回合卡_卡尾小字_暗色() = shot(true, "11-turn-tail-dark", { TurnRoom(listOf("tailed"), workRail(TURNS.getValue("going").face!!.live), turns = TAILED) }, TURN_H) {
        onNodeWithText("已回复 \"首页调研\"").assertExists()
        onNodeWithText("收到补充, 继续做").assertExists()
        onNodeWithText("3 分钟前").assertExists()
        onNodeWithText("执行记录").assertDoesNotExist()
    }

    // 出错: 取不到的图写明, 底部提示, 引用块在卡顶
    @Test fun 回合卡_出错_暗色() = shot(true, "11-turn-error-dark", { TurnRoom(listOf("error")) }, TURN_H) {
        onNodeWithText("网关断开, 后面的内容没取到").assertExists()
        quoteShown()
        onNodeWithText(MsgCards.MEDIA_GONE).assertExists()
    }

    // 已完成整卡: 头像与名字, 引用, 已停下卡头 (落定写已停下带原因, 不写已完成, #2422), 操作组收成 "3 步 · 最后一步" 一行, 长结论 "展开全文", 四张图 2x2 宫格, 文件, 小事实; 暗色与亮色
    @Test fun 回合卡_已完成_暗色() = shot(true, "11-turn-done-dark", { TurnRoom(listOf("done")) }, TURN_DONE_H) {
        onNodeWithText("已停下", substring = true).assertExists()
        onNodeWithText("做完了", substring = true).assertExists()
        onNodeWithText("三家的首页代表两种做法", substring = true).assertExists()
        onNodeWithText(MsgCards.FOLD_OPEN).assertDoesNotExist()
        onNodeWithText("三家布局对比").assertExists()
        onNodeWithText("1.1 MB").assertExists()
    }

    @Test fun 回合卡_已完成_亮色() = shot(false, "11-turn-done-light", { TurnRoom(listOf("done")) }, TURN_DONE_H) {
        onNodeWithText("做完了", substring = true).assertExists()
        onNodeWithText("已停下", substring = true).assertExists()
        onNodeWithText("执行记录").assertDoesNotExist()
        onNodeWithText("28 分钟前").assertExists()
    }

    // 看对话 (#2120 一): 卡尾首行右端 看对话 ↗, 只给盖了 conv 的桥接回合; 平时截图不给 (onConv = null), 这里显式给并核对键在
    @Test fun 回合卡_看对话_暗色() = shot(true, "11-turn-conv-dark", {
        val conv = com.hengxin.aioa.proto.MsgCardConv("ctx_grok", "botark", "acc-1", "proj-1")
        TurnRoom(listOf("done"), turns = TURNS.mapValues { (_, c) -> c.copy(face = c.face?.copy(conv = conv)) }, onConv = { _, _ -> })
    }, TURN_DONE_H) {
        onNodeWithText("${MsgCards.CONV_TITLE} ↗").assertExists()
        onNodeWithText("已停下", substring = true).assertExists()
    }

    // 中途补充靠右 (#827): 头行右对齐, 原话是自己发言同色的气泡; 暗色与亮色
    @Test fun 回合卡_补充靠右_暗色() = shot(true, "11-turn-insert-right-dark", { TurnRoom(listOf("going"), turns = INSERTED) }, TURN_H) {
        onNodeWithText(INSERT_TEXT).assertExists()
        onNodeWithText("补充").assertExists()
        onNodeWithText("5 分钟前").assertExists()
    }

    @Test fun 回合卡_补充靠右_亮色() = shot(false, "11-turn-insert-right-light", { TurnRoom(listOf("going"), turns = INSERTED) }, TURN_H) {
        onNodeWithText(INSERT_TEXT).assertExists()
    }

    // Multica 排法 (#797): 回合卡过程的折叠沿用 #805 的逐段折叠 (两种排法一样), 这里只出 Multica 下的截图, 并核对不画侧色条 (#808)
    @Test fun 回合卡_已完成_Multica() = shot(true, "11-turn-done-multica", { TurnRoom(listOf("done")) }, TURN_DONE_H, ChatLook.Multica) {
        quoteShown()
        onNodeWithText("做完了", substring = true).assertExists()
    }

    @Test fun 回合卡_进行中_Multica() = shot(true, "11-turn-going-multica", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live)) }, TURN_H, ChatLook.Multica) {
        onNodeWithText(MsgCards.MEDIA_WAIT).assertExists()
    }

    @Test fun 回合卡_已完成_Multica亮色() = shot(false, "11-turn-done-multica-light", { TurnRoom(listOf("done")) }, TURN_DONE_H, ChatLook.Multica)

    // 我那条收进回合卡 (#28146): 改前 (那条单独一行, 卡顶只写 回复 HX) / 只 @ Hark 收进卡顶 / @ 两个 Agent 留气泡
    @Test fun 回合卡_单艾特_改前() = shot(true, "12-ask-before", { TurnRoom(listOf("done")) }, TURN_DONE_H)

    @Test fun 回合卡_单艾特收进卡顶() = shot(true, "12-ask-folded", { TurnRoom(listOf("done"), folded = askFolded(listOf(HARK_SID))) }, TURN_DONE_H) {
        onNodeWithText("· $ASK_FOLDED", substring = true).assertExists()
        onAllNodesWithText("@Hark", substring = true).assertCountEquals(1)
    }

    @Test fun 回合卡_多艾特留气泡() = shot(true, "12-ask-multi", { TurnRoom(listOf("done"), ask = "@Hark @Grok $TURN_ASK", folded = askFolded(listOf(HARK_SID, GROK_SID))) }, TURN_DONE_H) {
        onAllNodesWithText(ASK_FOLDED, substring = true).assertCountEquals(0)
        quoteShown()
    }

    // 分段卡片 (#861): 默认只露最新一段, 点 "展开前面 3 条" 看全部 (我那段在最前)
    @Test fun 分段卡片_折叠_暗色() = shot(true, "11-conv-dark", room = { CardRoom(CONV_MSGS, CONV_OF) }) {
        onNodeWithText("展开前面 3 条").assertExists()
        onNodeWithText("结论", substring = true).assertExists()
    }

    @Test fun 分段卡片_展开_亮色() = shot(false, "11-conv-light-open", room = { CardRoom(CONV_MSGS, CONV_OF) }) {
        onNodeWithText("展开前面 3 条").performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        // 卡上方的标题也引了这句: 展开后多出我那段, 至少两处
        kotlin.test.assertTrue(onAllNodesWithText("帮我对比", substring = true).fetchSemanticsNodes().size >= 2)
        onNodeWithText("收起").assertExists()
    }
}
