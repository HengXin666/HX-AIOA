package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** 群信息 "工作区" 段的解码与文字 (#612 P6): 与协议 mapping.ts 同形, 状态词 / 会话词 / 手动贴法逐字核对协议, 重置确认的说明核对设计稿。 */
class WorkspaceTest {
    private fun root(): File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    private fun protocol(): String = File(root(), "protocol/src/v1/mapping.ts").readText()
    private fun lineOf(src: String, name: String): String = src.lines().first { it.contains("const $name") }

    // 协议里一行写完的词表整张取出, 多一项少一项都不等
    private fun recordOf(src: String, name: String): Map<String, String> =
        Regex("""(\w+): "([^"]*)"""").findAll(lineOf(src, name).substringAfter("= {")).associate { it.groupValues[1] to it.groupValues[2] }

    private val chatJson = """
        {"mapping":{"id":"m1","scope":{"kind":"project","id":"j:aioa"},"conn":"c1","ws":"0a1b2c3d4e5f","owner":"u_hx","created":1765500000000},
         "level":"project",
         "status":{"online":true,"checkedAt":1765500100000,"agents":[
           {"tok":"t1","grant":"ctx_1","name":"Codex","state":"working","planStep":2,"planTotal":5,"ckpt":{"phase":"verify","decision":"单测过","at":"2026-12-12T06:00:00Z"},"branch":"hxoa/oa_2-612-p6","last":1765500090000,"online":true,"session":"ready","gen":2},
           {"tok":"t2","name":"本机","state":"idle"},
           {"tok":"","name":"坏的","state":"idle"}
         ]}}
    """.trimIndent()

    @Test
    fun 解码群的工作区() {
        val w = WorkspaceDecode.chat(JSONObject(chatJson))
        val m = w.mapping!!
        assertEquals(MappingLevel.PROJECT, w.level)
        assertEquals("j:aioa", m.scope)
        assertEquals("u_hx", m.owner)
        assertTrue(w.status!!.online)
        assertEquals(listOf("t1", "t2"), w.status!!.agents.map { it.tok }, "缺 tok 的丢掉")
        val a = w.status!!.agents[0]
        assertEquals("ctx_1", a.grant)
        assertEquals(2, a.planStep)
        assertEquals("verify", a.ckpt?.phase)
        assertEquals("ready", a.session)
        assertEquals(2, a.gen)
        assertNull(w.status!!.agents[1].grant, "不是经映射接入的没有 grant")
        assertNull(w.wsName)
        assertFalse(w.ownerGone)
    }

    @Test
    fun 没有映射() {
        val w = WorkspaceDecode.chat(JSONObject("""{"mapping":null}"""))
        assertNull(w.mapping)
        assertNull(w.status)
    }

    @Test
    fun 后加的wsName与ownerGone两处都认() {
        val top = JSONObject(chatJson).put("wsName", "HX-AIOA").put("ownerGone", true)
        WorkspaceDecode.chat(top).let { assertEquals("HX-AIOA", it.wsName); assertTrue(it.ownerGone) }
        val inner = JSONObject(chatJson).also { it.getJSONObject("status").put("wsName", "HX-Home").put("ownerGone", true) }
        WorkspaceDecode.chat(inner).let { assertEquals("HX-Home", it.wsName); assertTrue(it.ownerGone) }
    }

    @Test
    fun 群的映射与继承() {
        val r = WorkspaceDecode.read(JSONObject("""{"mapping":null,"effective":{"level":"domain","mapping":{"id":"m2","scope":{"kind":"domain","id":"d:fe"},"conn":"c1","ws":"w1","owner":"u_hx","created":1}}}"""))
        assertNull(r.mapping)
        assertEquals(MappingLevel.DOMAIN, r.level)
        assertEquals("d:fe", r.effective?.scope)
        val room = WorkspaceDecode.mapping(JSONObject("""{"id":"m3","scope":{"kind":"room","channel":"后端"},"conn":"c1","ws":"w1","owner":"u_hx","created":1}"""))
        assertEquals(MappingLevel.ROOM, room?.level)
        assertEquals("后端", room?.scope)
        assertEquals("r:后端", Workspace.scopeKey(MappingLevel.ROOM, "后端"))
        assertEquals("d:fe", Workspace.scopeKey(MappingLevel.DOMAIN, "d:fe"))
        assertEquals("j:aioa", Workspace.scopeKey(MappingLevel.PROJECT, "j:aioa"))
    }

    @Test
    fun 重置与吊销的回应() {
        val hark = WorkspaceDecode.reset(JSONObject("""{"session":{"grant":"ctx_1","via":"manual","gen":3,"initVersion":0,"resetAt":1},"manual":{"line":"新开一个对话, 发这段初始化提示","text":"你好 Hark"}}"""))
        assertEquals(3, hark.gen)
        assertEquals("你好 Hark", hark.manual?.text)
        assertEquals(Workspace.MANUAL_LINE.getValue("reset"), hark.manual?.line)
        val gw = WorkspaceDecode.reset(JSONObject("""{"session":{"grant":"ctx_2","via":"gateway","gateway":"g","agentId":"a","gen":2,"initVersion":0}}"""))
        assertNull(gw.manual)
        assertTrue(WorkspaceDecode.revokePending(JSONObject("""{"ok":true,"pending":true}""")))
        assertFalse(WorkspaceDecode.revokePending(JSONObject("""{"ok":true,"pending":false}""")))
    }

    @Test
    fun 行的文字() {
        val a = WorkspaceDecode.chat(JSONObject(chatJson)).status!!.agents[0]
        assertEquals(listOf("第 2/5 步 · 验证: 单测过", "hxoa/oa_2-612-p6 · 第 2 轮"), Workspace.agentLines(a, false, 1765500090000))
        assertEquals(emptyList(), Workspace.agentLines(MappedAgent("t", "x", "idle"), false, 0), "不是经映射接入又没进度: 没有次行")
        assertEquals(listOf("第 1 轮"), Workspace.agentLines(MappedAgent("t", "x", "idle", grant = "g"), false, 0), "经映射接入没派过活也写第几轮")
        assertEquals("离线前: 在做 · 2 分钟前", Workspace.staleLine(a, 1765500090000 + 2 * 60_000))
        assertEquals(listOf("在 Hark 对话里发需求, 它在那里回复", "第 1 轮"), Workspace.agentLines(MappedAgent("t", "Hark", "idle", grant = "g"), false, 0))
        assertTrue(Workspace.adapterOf(MappedAgent("t", "我的助手", "idle", product = "hark")).manual, "有 product 先认 product")
        assertFalse(Workspace.adapterOf(MappedAgent("t", "Hark", "idle", product = "codex")).manual)
        assertEquals("在做" to false, Workspace.chip(a), "会话已初始化不另出标签")
        assertEquals("待补说明" to true, Workspace.chip(a.copy(state = "waiting", session = "stale")), "等待 + 待补说明只出一个")
        assertEquals("代码位置 0a1b2c3d", Workspace.fallbackName("0a1b2c3d4e5f"))
        assertEquals("本群覆盖", Workspace.inherit(MappingLevel.ROOM, "产品组"))
        assertEquals("继承自项目 HX-AIOA", Workspace.inherit(MappingLevel.PROJECT, "HX-AIOA"))
        assertEquals("继承自域", Workspace.inherit(MappingLevel.DOMAIN, null))
        assertEquals("0a1b2c3d", Workspace.shortId("0a1b2c3d4e5f"))
        assertEquals("刚刚", Workspace.ago(1_000, 30_000))
        assertEquals("5 分钟前", Workspace.ago(0 + 1, 5 * 60_000 + 1))
        assertEquals("2 小时前", Workspace.ago(1, 2 * 3_600_000 + 1))
        assertEquals("", Workspace.ago(null, 1))
        assertEquals("在做", Workspace.stateLabel("working"))
        assertEquals("未知", Workspace.stateLabel("未知"), "不认识的状态原样写")
    }

    @Test
    fun 词表逐字同协议() {
        val src = protocol()
        assertEquals(recordOf(src, "MAPPED_AGENT_STATE_LABEL"), Workspace.STATE_LABEL, "状态词")
        assertEquals(recordOf(src, "AGENT_SESSION_STATE_LABEL"), Workspace.SESSION_LABEL, "会话词")
        assertEquals(recordOf(src, "MANUAL_PASTE_LINE"), Workspace.MANUAL_LINE, "贴法")
        assertEquals(recordOf(src, "MAPPING_LEVEL_LABEL"), MappingLevel.entries.associate { it.wire to it.label }, "层级")
        assertTrue(src.contains("const ROOM_KEY_PREFIX = \"r:\""))
        assertTrue(src.contains("manualDispatchLine = (productName: string): string => `在 ${'$'}{productName} 对话里发需求, 它在那里回复`"), "Hark 标注同协议")
        // #1167: 手动产品由协议的产品适配器声明 (agent-adapter-hark.ts)
        val hark = File(root(), "protocol/src/v1/agent-adapter-hark.ts").readText()
        AgentAdapters.manualProducts.forEach { p -> assertTrue(hark.contains("override readonly product: AgentProduct = \"$p\"") && hark.contains("override readonly manual = true"), "手动产品 $p 同协议") }
    }

    @Test
    fun 重置确认的说明同设计稿() {
        val doc = File(root(), "docs/design/workspace-mapping.md").readText()
        assertTrue(doc.contains(Workspace.RESET_NOTE))
    }

    @Test
    fun 一层多个工作区() {
        val m = WorkspaceDecode.mapping(JSONObject("""{"id":"m4","scope":{"kind":"project","id":"j:a"},"conn":"c1","ws":"w1","owner":"u_hx","created":1,"binds":[{"conn":"c1","ws":"w1","note":"主仓","name":"HX-AIOA","host":"本机","path":"/x"},{"conn":"c2","ws":"w2","name":"HX-Home"}]}"""))!!
        assertEquals(listOf(WsBind("c1", "w1", "主仓", "HX-AIOA", "本机", "/x"), WsBind("c2", "w2", name = "HX-Home")), m.binds)
        assertEquals("2 个代码位置", Workspace.bindsLabel(m))
        assertEquals("HX-AIOA · 本机", Workspace.bindTitle(m.binds[0]))
        val old = WorkspaceDecode.mapping(JSONObject("""{"id":"m5","scope":{"kind":"project","id":"j:a"},"conn":"c1","ws":"w1","owner":"u_hx","created":1}"""))!!
        assertEquals(listOf(WsBind("c1", "w1")), old.binds, "旧服务端只有 conn / ws 时当一个绑定")
        assertNull(Workspace.bindsLabel(old))
        val place = { l: MappingLevel -> if (l == MappingLevel.PROJECT) "HX-AIOA" else null }
        assertEquals("已映射 2 个代码位置", Workspace.entryValue(MappingRead(m, m, MappingLevel.PROJECT), null, place), "设置行: 多个写个数")
        assertEquals("HX-AIOA", Workspace.entryValue(m.copy(binds = m.binds.take(1)).let { MappingRead(it, it, MappingLevel.PROJECT) }, null, place), "一个写名字")
        assertEquals("继承自项目 HX-AIOA · 2 个", Workspace.entryValue(MappingRead(null, m, MappingLevel.PROJECT), null, place))
        assertEquals("删除项目映射", Workspace.drop(MappingLevel.PROJECT))
        assertEquals("删除本群映射", Workspace.drop(MappingLevel.ROOM))
        val src = protocol()
        assertTrue(src.contains("MAPPING_BINDS_MAX = ${Workspace.BINDS_MAX}") && src.contains("WS_BIND_NOTE_MAX = ${Workspace.NOTE_MAX}"), "上限同协议")
    }

    @Test
    fun 群信息按工作区分组() {
        val w = WorkspaceDecode.chat(
            JSONObject(
                """{"mapping":{"id":"m6","scope":{"kind":"project","id":"j:a"},"conn":"c1","ws":"w1","owner":"u_hx","created":1,"binds":[{"conn":"c1","ws":"w1","name":"HX-AIOA","host":"本机","note":"主仓"},{"conn":"c2","ws":"w2","name":"HX-Home","host":"VPS"}]},"level":"project",
                "status":{"online":true,"checkedAt":5,"binds":[{"conn":"c1","ws":"w1","name":"HX-AIOA","host":"本机","note":"主仓","online":true},{"conn":"c2","ws":"w2","name":"HX-Home","host":"VPS","online":false}],
                "agents":[{"tok":"t1","name":"Codex","state":"working","conn":"c1","ws":"w1"},{"tok":"t2","name":"Hark","state":"idle","conn":"c2","ws":"w2"},{"tok":"t3","name":"本机","state":"idle"}]}}""",
            ),
        )
        val g = Workspace.groups(w)
        assertEquals(listOf("HX-AIOA · 本机" to listOf("t1", "t3"), "HX-Home · VPS" to listOf("t2")), g.map { Workspace.bindTitle(it.bind) to it.agents.map { a -> a.tok } }, "认不出所在的归第一组")
        assertEquals(listOf(true, false), g.map { it.bind.online })
        assertEquals("主仓", Workspace.groupSub(g[0]))
        assertEquals(Workspace.GROUP_EMPTY, Workspace.groupSub(g[1].copy(agents = emptyList())))
        // 旧服务端: 状态里没有 binds, 按映射的绑定, 第一个用服务端给的 wsName
        val old = w.copy(status = w.status!!.copy(binds = emptyList()), wsName = "HX-AIOA 新名")
        assertEquals(listOf("HX-AIOA 新名 · 本机", "HX-Home · VPS"), Workspace.groups(old).map { Workspace.bindTitle(it.bind) })
        assertTrue(Workspace.groups(old).all { it.bind.online })
        assertEquals(1, Workspace.groups(WorkspaceDecode.chat(JSONObject(chatJson))).size, "一个绑定一组")
        val half = listOf(WsBindGroup(WsBindStatus("c", "w", online = true), emptyList()), WsBindGroup(WsBindStatus("v", "h", online = false), emptyList()))
        assertEquals("1 个离线", Workspace.healthLabel(Workspace.offlineCount(half, true), half.size), "部分离线写个数")
        assertEquals(Workspace.ONLINE, Workspace.healthLabel(Workspace.offlineCount(half.take(1), true), 1))
        assertEquals(Workspace.OFFLINE, Workspace.healthLabel(Workspace.offlineCount(half, false), half.size), "整体离线")
    }
}
