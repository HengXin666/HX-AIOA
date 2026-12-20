package com.hengxin.aioa.proto

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

private val ROOT = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }

/** 仓库自带的任务模板 (#705): 协议 agent-templates.json 原样解析; 截图与单测拿它当服务端回的数据。 */
fun protocolTemplates(): List<AgentTemplate> =
    ConnectTemplates.parse(org.json.JSONObject(File(ROOT, "protocol/src/v1/agent-templates.json").readText()).getJSONArray("templates"))

/** 任务模板 (#705): 解析, 按种类筛选, 选中后的任务, 草稿与干活方式与 Web (protocol templatesFor / templateTask / pickTemplate / switchTemplateKind) 同结果, 文案与协议逐字核对。 */
class ConnectTemplatesTest {
    private val all = protocolTemplates()

    @Test
    fun 解析与按种类筛选() {
        assertEquals(listOf("羊毛优惠", "每日简报", "盯动态", "到货提醒", "依赖更新", "持仓跟踪"), all.map { it.name })
        assertEquals(all.map { it.id }, ConnectTemplates.fits(all, AgentKind.CLOUD_POLL).map { it.id }, "定时巡群: 完整接入与仅推送都算")
        assertEquals(all.size, ConnectTemplates.fits(all, AgentKind.CLOUD_USER).size)
        assertTrue(all.all { it.once != null && it.task != null && it.cadence != null }, "自带的都给了两种原话")
        assertEquals("restock", all.first { it.id == "restock" }.tag?.optString("id"), "到货提醒带自己的标签")
        assertTrue(ConnectTemplates.parse(null).isEmpty(), "旧服务端没有字段: 空, 不补默认")
        assertTrue(ConnectTemplates.parse(org.json.JSONArray("[{\"id\":\"\"},{\"id\":\"x\"}]")).isEmpty(), "坏项跳过")
    }

    @Test
    fun 定时带节奏一次性不带() {
        val restock = all.first { it.id == "restock" }
        assertEquals("cloud-push", ConnectTemplates.route(restock, AgentKind.CLOUD_POLL))
        assertEquals(listOf("push"), ConnectTemplates.values(restock, AgentKind.CLOUD_POLL, mapOf("mode" to listOf("full")))["mode"])
        assertEquals(listOf("full"), ConnectTemplates.values(all[0], AgentKind.CLOUD_POLL, mapOf("mode" to listOf("push")))["mode"])
        assertEquals(mapOf("ttl" to listOf("7")), ConnectTemplates.values(restock, AgentKind.CLOUD_USER, mapOf("ttl" to listOf("7"))))
        all.forEach { t ->
            assertEquals("${ConnectTemplates.CADENCE_LEAD}${t.cadence}。${t.task!!.replace(ConnectTemplates.VAR_ROOM, "本群")}", ConnectTemplates.task(t, AgentKind.CLOUD_POLL, ""), "${t.id} 节奏进原话")
            assertEquals(t.once!!.replace(ConnectTemplates.VAR_ROOM, "本群"), ConnectTemplates.task(t, AgentKind.CLOUD_USER, ""), "${t.id} 用户触发是一次性原话")
            assertEquals(ConnectTemplates.task(t, AgentKind.CLOUD_USER, ""), ConnectTemplates.task(t, AgentKind.LOCAL, ""), "${t.id} 本地同用户触发")
        }
        val daily = all.first { it.id == "daily" }
        assertTrue("「科技早报」" in ConnectTemplates.task(daily, AgentKind.CLOUD_POLL, "科技早报") && ConnectTemplates.VAR_ROOM !in ConnectTemplates.task(daily, AgentKind.CLOUD_POLL, "科技早报"))
        assertTrue("「本群」" in ConnectTemplates.task(daily, AgentKind.CLOUD_POLL, " "))
    }

    @Test
    fun 换模板存草稿选回换回() {
        val k = AgentKind.CLOUD_POLL
        val (a, b) = all
        val s1 = ConnectTemplates.pick(TemplatePick(null, "我自己写的任务", ""), all, a.id, k, "")
        assertEquals(TemplatePick(a.id, ConnectTemplates.task(a, k, ""), "我自己写的任务"), s1)
        val s2 = ConnectTemplates.pick(s1, all, b.id, k, "")
        assertEquals("我自己写的任务", s2.draft, "模板之间换不丢草稿")
        assertEquals(TemplatePick(null, "我自己写的任务", ""), ConnectTemplates.pick(s2, all, null, k, ""), "选回自己写换回")
        val edited = s2.copy(task = s2.task + " 再加一句")
        assertEquals(TemplatePick(null, edited.task, ""), ConnectTemplates.pick(edited, all, null, k, ""), "改过的模板原话留着")
        assertEquals(ConnectTemplates.task(a, AgentKind.CLOUD_USER, ""), ConnectTemplates.switchKind(s1, all, k, AgentKind.CLOUD_USER, "").task, "换到用户触发换成一次性原话")
        assertEquals("改过", ConnectTemplates.switchKind(s1.copy(task = "改过"), all, k, AgentKind.CLOUD_USER, "").task)
    }

    @Test
    fun 文案同协议() {
        val ts = File(ROOT, "protocol/src/v1/agent-connect.ts").readText()
        listOf(
            "TEMPLATE_PICK" to ConnectTemplates.PICK, "TEMPLATE_NONE" to ConnectTemplates.NONE, "TEMPLATE_SAMPLE" to ConnectTemplates.SAMPLE, "TEMPLATE_VAR_ROOM" to ConnectTemplates.VAR_ROOM,
            "TEMPLATE_CADENCE_LEAD" to ConnectTemplates.CADENCE_LEAD, "TEMPLATE_DRAFT_KEPT" to ConnectTemplates.DRAFT_KEPT, "TEMPLATE_LOAD_FAIL" to ConnectTemplates.LOAD_FAIL,
        ).forEach { (k, v) -> assertTrue("export const $k = \"$v\";" in ts, "$k 与协议不一致") }
    }
}
