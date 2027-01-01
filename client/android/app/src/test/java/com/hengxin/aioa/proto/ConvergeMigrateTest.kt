package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** GET /converge/migrate 的解析与句子 (#2541): 句子与协议 migrationRunLine 逐字一致。 */
class ConvergeMigrateTest {
    private val body = JSONObject(
        """
        {"plan":{"steps":[{},{},{},{}],"rollback":[{},{},{},{}],"counts":{"domains":1,"projects":1,"chats":2,"notifies":1,"stars":0},
          "byDomain":[{"domain":"d1","name":"前端","project":"j:p1","workspace":"w:team","chats":2,"notifies":1,"stars":0}],
          "skipped":[{"domain":"d2","why":"原项目 gone 不在, 拿不到工作区"}]},
         "line":"域 1 个 → 新项目 1 个",
         "runs":[{"id":"mr_2","at":5,"by":"owner","state":"failed","counts":{"domains":1,"projects":1,"chats":2,"notifies":1,"stars":0},"total":4,"applied":2,"rolledBack":2,"error":"KV 写挂了","undoSteps":0},
                 {"id":"mr_1","at":3,"by":"owner","state":"applied","counts":{"domains":1,"projects":1,"chats":2,"notifies":1,"stars":0},"total":4,"applied":4,"rolledBack":0,"undoSteps":4}]}
        """.trimIndent(),
    )

    @Test
    fun 解出计划与记录() {
        val v = ConvergeMigrate.parse(body)!!
        assertEquals(4, v.steps)
        assertEquals(MigrateCounts(1, 1, 2, 1, 0), v.counts)
        assertEquals(listOf("前端"), v.byDomain.map { it.name })
        assertEquals("d2" to "原项目 gone 不在, 拿不到工作区", v.skipped.single())
        assertEquals("mr_1", v.undoable?.id)
        assertNull(ConvergeMigrate.parse(JSONObject("""{"error":"没有这个接口"}""")))
    }

    @Test
    fun 句子同协议() {
        val v = ConvergeMigrate.parse(body)!!
        assertEquals("第 3 步失败 (KV 写挂了), 已自动回滚 2 步", v.runs[0].line)
        assertEquals("已迁: 写库 4/4 步", v.runs[1].line)
        assertEquals("写库中, 共 4 步", v.runs[1].copy(state = MIGRATE_APPLYING).line)
        assertEquals("已回滚 4 步", v.runs[1].copy(state = MIGRATE_ROLLED_BACK, rolledBack = 4).line)
        val b = ConvergeMigrate.applyBody(4)
        assertEquals(true to 4, b.getBoolean("apply") to b.getInt("steps"))
    }

    @Test
    fun 三步状态() {
        val v = ConvergeMigrate.parse(body)!!
        assertEquals(listOf(ConvergeMigrateText.DONE, ConvergeMigrateText.ERROR, ConvergeMigrateText.TODO), ConvergeMigrateText.flow(v.runs[0], false, 4).map { it.third })
        assertEquals(listOf(ConvergeMigrateText.DONE, ConvergeMigrateText.DONE, ConvergeMigrateText.CURRENT), ConvergeMigrateText.flow(v.runs[1], false, 0).map { it.third })
        assertEquals(ConvergeMigrateText.CURRENT, ConvergeMigrateText.flow(null, true, 4)[1].third)
        assertEquals("2 小时前 · 域 1 个 · 群 2 个", ConvergeMigrateText.runSub(v.runs[1].copy(at = 0), 2 * 3_600_000L))
    }
}
