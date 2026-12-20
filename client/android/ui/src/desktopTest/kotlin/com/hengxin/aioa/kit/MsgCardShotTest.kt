package com.hengxin.aioa.kit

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
import com.hengxin.aioa.proto.TurnRecord
import com.hengxin.aioa.proto.TurnRecordItem
import com.hengxin.aioa.ui.chat.TurnRecordBody
import com.hengxin.aioa.ui.chat.TurnFoldRow
import com.hengxin.aioa.proto.MsgCardPart
import com.hengxin.aioa.proto.MsgCardTimes
import com.hengxin.aioa.proto.TurnFold
import com.hengxin.aioa.proto.TurnFoldItem
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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
private const val TURN_DONE_H = 1500
private const val FOLD_OPEN_H = 2200

private class Fx(val title: String, val card: MsgCard)
private val FX: Map<String, Fx> = JSONArray(File("$FX_DIR/cards.json").readText()).let { a ->
    (0 until a.length()).associate { i -> a.getJSONObject(i).let { it.getString("name") to Fx(it.getString("title"), MsgCards.parse(it.getJSONObject("card"))!!) } }
}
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

// 回合卡 (#687): 群里 @ 桥接的 Hark 后转回的卡, 样例 turns.json (协议 turnApply 的输出); 卡自带外框不套气泡, 头像与名字在卡上方, 引用块在卡顶 (只留发起人)
// 样例的时间是一次真实回合 (秒级); 截图搬到同一个钟 TURN_NOW 附近并拉开 TURN_STRETCH 倍, 消息头, 卡里每段, 弹层时间一致 (同 Web dev-harness &turn):
// 卡开张 = 消息时间, 已完成 40 分钟前, 出错 20 分钟前, 工作中 8.5 分钟前 (动态落在 "刚刚", 每段 "N 分钟前")
private const val TURN_STRETCH = 6
private val TURN_STAMPS = setOf("at", "upd", "liveAt")
private val TURN_AGO = mapOf("done" to 40.0, "error" to 20.0, "going" to 8.5)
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
// 执行记录 (同 Web &turn 的 TURN_RECORD): 接入人私下说的在前, 这一回合标出, 最后一条还在跑; 时间与工作中那张卡同一个钟
private val RECORD = TurnRecord(
    "Hark", "HX",
    listOf(
        TurnRecordItem("r0", true, "先帮我把 NAS 调研的大纲列一下", TURN_NOW - 40 * MIN_MS, emptyList(), null, false),
        TurnRecordItem("r1", false, "大纲: 1. 首页布局 2. 应用管理 3. 存储视图", TURN_NOW - 39 * MIN_MS, emptyList(), null, false),
        TurnRecordItem("r2", true, "HX 在群「AIOA 开发群」说: 调研群晖 DSM, 飞牛 fnOS, Unraid 三家 NAS 的首页布局", TURN_NOW - 9 * MIN_MS, emptyList(), null, true),
        TurnRecordItem("r3", false, "收到, 开始做。", TURN_NOW - 13 * MIN_MS / 2, listOf(MsgCardStep("web_search", "done", "群晖 DSM 7 桌面 · 8 条结果")), null, true),
        TurnRecordItem("r4", false, "", TURN_NOW - MIN_MS / 2, listOf(MsgCardStep("generate_image", MsgCards.RUNNING)), "正在执行 generate_image", true),
    ),
    null,
)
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

// 群里先有一条人说的话 (林), 再是我 @Hark 的那句, 后面是回合卡: 卡总画头像与名字, 引用 (回复 HX) 在卡顶, 卡头次行有 "更新于" 与 执行记录;
// 时间都取同一个钟 (消息头 = 卡开张, @ 早半分钟); 工作中时输入框上方是工作轨; record 给了是点开的执行记录弹层
@Composable
private fun TurnRoom(cards: List<String>, rail: ChatRail? = null, record: Result<TurnRecord>? = null, open: Boolean = false, turns: Map<String, MsgCard> = TURNS, above: (ChatMsg) -> (@Composable () -> Unit)? = { null }) {
    val first = turnOpen(cards.first())
    val room = remember {
        ChatRoomState(ME) { hm(TURN_NOW) }.apply {
            append(ChatMsg("t-lin", LIN, "NAS 首页先调研一下再定稿", hm(first - 2 * MIN_MS), divider = "今天 ${hm(first - 2 * MIN_MS)}"), animate = false)
            append(ChatMsg("t0", ME, "@Hark $TURN_ASK", hm(first - MIN_MS / 2)), animate = false)
            cards.forEach { append(ChatMsg("t-$it", HARK, "回合卡", hm(turnOpen(it)), replyTo = "t0", quote = ChatQuote("HX", "@Hark $TURN_ASK"), card = true), animate = false) }
            names = true; subtitle = "3 人在线"
        }
    }
    val handler = remember {
        object : ChatRoomHandler {
            override suspend fun send(msg: ChatMsg) = true
            override fun avatar(who: Who): @Composable (Dp) -> Unit = { size: Dp -> KitAvatar(who.name, size, fallbackFace(who)) }
            override fun before(msg: ChatMsg): (@Composable () -> Unit)? = above(msg)
            override fun content(msg: ChatMsg): (@Composable (Color) -> Unit)? = turns[msg.id.removePrefix("t-")]?.let { card ->
                { _: Color ->
                    val fg = Aioa.colors.text
                    MsgCardView(card, fg, { Md(it, fg) }, { Media(it) }, file = { GroupFile(it) }, bitmap = { m -> CAT.takeIf { m.file != null } }, onRecord = {}, now = TURN_NOW)
                }
            }
        }
    }
    val page: @Composable () -> Unit = { ChatRoom(room, handler, "AIOA 开发群", count = 3, composerTop = { rail?.let { ChatWorkRail(it, {}) } }) }
    // 弹层同 App TurnRecordPanel (Sheet), 截图同窗口摆 (ShotSheet)
    if (open) ShotSheet(page) { TurnRecordBody(record, TURN_NOW) } else page()
}

// 中途补充 (#805 #827): 工作中那张卡里主人补了一句, 靠右画成自己发言的气泡, 头行 "HX 补充 N 分钟前" 右对齐
private const val INSERT_TEXT = "顺便把 Unraid 的 Docker 页也截一张"
private val INSERTED: Map<String, MsgCard> = TURNS.getValue("going").let { c ->
    val ins = MsgCardPart.Note(false, INSERT_TEXT, MsgCardTimes(TURN_NOW - 5 * MIN_MS), ins = 42, by = "HX")
    mapOf("going" to c.copy(parts = c.parts.take(1) + ins + c.parts.drop(1)))
}

// 同一 Agent 三个回合 (#827, 切点 ui.chat.turn.fold): 已完成与出错的两张收在最新那张 (工作中) 上方一行, 点开就地展开; 规则走 proto TurnFold (与 App GroupRoom 同)
private val FOLD_NAMES = listOf("done", "error", "going")
private val FOLD_TITLES = mapOf("done" to "画一只橘猫, 顺便查下橘猫的性格", "error" to "对比三家云的价格", "going" to TURN_ASK)
private val FOLD_TURNS: Map<String, MsgCard> = FOLD_NAMES.associateWith { n -> TURNS.getValue(n).let { c -> c.copy(face = c.face!!.copy(title = FOLD_TITLES.getValue(n))) } }
private val FOLDS = TurnFold.of(FOLD_NAMES.mapIndexed { i, n -> TurnFoldItem(i + 1L, HARK_SID, FOLD_TURNS[n]) })
private val FOLD_BRIEFS = FOLDS.under.values.first().map { TurnFold.brief(FOLD_TURNS.getValue(FOLD_NAMES[(it - 1).toInt()])) }
private val FOLD_LINE = TurnFold.line(FOLD_BRIEFS)

@Composable
private fun FoldRoom(start: Boolean) {
    var open by remember { mutableStateOf(start) }
    val shown = FOLD_NAMES.filterIndexed { i, _ -> open || (i + 1L) !in FOLDS.hidden }
    val last = "t-" + FOLD_NAMES[(FOLDS.under.keys.first() - 1).toInt()]
    key(open) { TurnRoom(shown, turns = FOLD_TURNS, above = { m -> if (m.id == last) ({ TurnFoldRow(FOLD_BRIEFS, null, open) { open = !open } }) else null }) }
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

    // 暗色点开第一张卡片的操作组, 看到每一步
    @Test fun 聚合卡片_暗色() = shot(true, "10-card-dark") {
        onNodeWithText("3 步操作").performClick()
        onNodeWithText("web_search", substring = true).assertExists()
        onNodeWithText("1 步进行中").assertExists()
    }

    @Test fun 聚合卡片_亮色() = shot(false, "10-card-light") {
        onNodeWithText("橘猫资料.pdf").assertExists()
    }

    // 回合卡截图画布加高, 整张卡 (头像名字, 引用, 卡头, 正文, 宫格, 小事实) 都在图里, 不从中段截起
    // 工作中: 首段, 两张带说明的图聚成宫格 (一张已存成群文件, 一张还在取)
    // 卡头次行: 状态词, "更新于", 执行记录键 (两端同位置); 每段 "N 分钟前", 动态 "刚刚"; 输入框上方工作轨写 "Hark: 正在执行 generate_image"
    @Test fun 回合卡_进行中_暗色() = shot(true, "11-turn-going-dark", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live)) }, TURN_H) {
        onNodeWithText("工作中").assertExists()
        onNodeWithText(MsgCards.MEDIA_WAIT).assertExists()
        onNodeWithText("回复 HX").assertExists()
        onNodeWithText(MsgCards.RECORD).assertExists()
        onNodeWithText("${MsgCards.UPDATED} 2 分钟前").assertExists()
        onNodeWithText("6 分钟前").assertExists()
        onNodeWithText("4 分钟前 · 更新 2 分钟前").assertExists()
        onNodeWithText(MsgCards.JUST).assertExists()
        onNodeWithText("Hark: 正在执行 generate_image").assertExists()
    }

    // 执行记录弹层 (#712, 同 Web 抽屉): 网关里这个对话, 这一回合标出, 进行中那步工具名旁转圈
    @Test fun 执行记录_暗色() = shot(true, "11-turn-record-dark", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live), Result.success(RECORD), open = true) }, TURN_H) {
        onNodeWithText("Hark 在网关里的对话, HX 接入").assertExists()
        onAllNodesWithText(MsgCards.RECORD_TURN).assertCountEquals(3)
        onNodeWithText("generate_image").assertExists()
        onNodeWithText("群晖 DSM 7 桌面 · 8 条结果").assertExists()
    }

    @Test fun 执行记录_亮色() = shot(false, "11-turn-record-light", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live), Result.success(RECORD), open = true) }, TURN_H) {
        onNodeWithText("先帮我把 NAS 调研的大纲列一下").assertExists()
    }

    // 没权限 (403): 写服务端原话 "只有接入它的人与能 @ 它的群成员能看执行记录"
    @Test fun 执行记录_无权限() = shot(true, "11-turn-record-denied", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live), Result.failure(IllegalStateException(MsgCards.RECORD_DENIED)), open = true) }, TURN_H) {
        onNodeWithText(MsgCards.RECORD_DENIED).assertExists()
    }

    // 出错: 取不到的图写明, 底部提示, 引用块在卡顶
    @Test fun 回合卡_出错_暗色() = shot(true, "11-turn-error-dark", { TurnRoom(listOf("error")) }, TURN_H) {
        onNodeWithText("网关断开, 后面的内容没取到").assertExists()
        onNodeWithText("回复 HX").assertExists()
        onNodeWithText(MsgCards.MEDIA_GONE).assertExists()
    }

    // 已完成整卡: 头像与名字, 引用, 已完成卡头, 操作组收成 "3 步 · 最后一步" 一行, 长结论 "展开全文", 四张图 2x2 宫格, 文件, 小事实; 暗色与亮色
    @Test fun 回合卡_已完成_暗色() = shot(true, "11-turn-done-dark", { TurnRoom(listOf("done")) }, TURN_DONE_H) {
        onNodeWithText("已完成").assertExists()
        onNodeWithText("3 步 · generate_image").assertExists()
        onNodeWithText(MsgCards.FOLD_OPEN).assertExists()
        onNodeWithText("三家布局对比").assertExists()
        onNodeWithText("1.1 MB").assertExists()
    }

    @Test fun 回合卡_已完成_亮色() = shot(false, "11-turn-done-light", { TurnRoom(listOf("done")) }, TURN_DONE_H) {
        onNodeWithText(MsgCards.FOLD_OPEN).assertExists()
        onNodeWithText("已完成").assertExists()
        onNodeWithText(MsgCards.RECORD).assertExists()
        onNodeWithText("${MsgCards.UPDATED} 28 分钟前").assertExists()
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

    // 同一 Agent 更早的两个已结束回合收成一行 "更早 2 个回合 · 对比三家云的价格, 画一只橘猫…", 只剩最新那张
    @Test fun 回合卡_更早收起_暗色() = shot(true, "11-turn-folded-dark", { FoldRoom(false) }, TURN_H) {
        onNodeWithText(FOLD_LINE).assertExists()
        onAllNodesWithText(FOLD_TITLES.getValue("error")).assertCountEquals(0)
    }

    @Test fun 回合卡_更早收起_亮色() = shot(false, "11-turn-folded-light", { FoldRoom(false) }, TURN_H) {
        onNodeWithText(FOLD_LINE).assertExists()
    }

    // 点那一行就地展开: 出错那张回到原位置, 那一行改写 "收起更早的回合"
    @Test fun 回合卡_更早展开_暗色() = shot(true, "11-turn-unfolded-dark", { FoldRoom(false) }, FOLD_OPEN_H) {
        onNodeWithText(FOLD_LINE).performClick()
        mainClock.advanceTimeBy(SETTLE_MS)
        onNodeWithText(TurnFold.CLOSE_ALL).assertExists()
        onNodeWithText("网关断开, 后面的内容没取到").assertExists()
    }

    // Multica 排法 (#797): 回合卡过程的折叠沿用 #805 的逐段折叠 (两种排法一样), 这里只出 Multica 下的截图, 并核对不画侧色条 (#808)
    @Test fun 回合卡_已完成_Multica() = shot(true, "11-turn-done-multica", { TurnRoom(listOf("done")) }, TURN_DONE_H, ChatLook.Multica) {
        onNodeWithText("回复 HX").assertExists()
    }

    @Test fun 回合卡_进行中_Multica() = shot(true, "11-turn-going-multica", { TurnRoom(listOf("going"), workRail(TURNS.getValue("going").face!!.live)) }, TURN_H, ChatLook.Multica) {
        onNodeWithText(MsgCards.MEDIA_WAIT).assertExists()
    }

    @Test fun 回合卡_已完成_Multica亮色() = shot(false, "11-turn-done-multica-light", { TurnRoom(listOf("done")) }, TURN_DONE_H, ChatLook.Multica)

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
