package com.hengxin.aioa.proto

import org.json.JSONObject

// 域迁成项目 (#2541, 照协议 converge-migrate.ts 移植): GET /converge/migrate 的计划与执行记录; 句子与协议 migrationRunLine 逐字一致, 单测 ConvergeMigrateTest 核对
const val MIGRATE_APPLYING = "applying"
const val MIGRATE_APPLIED = "applied"
const val MIGRATE_FAILED = "failed"
const val MIGRATE_ROLLED_BACK = "rolled_back"

data class MigrateCounts(val domains: Int, val projects: Int, val chats: Int, val notifies: Int, val stars: Int)

/** 计划里每个域一行: 域 → 同名新项目, 原项目, 搬几个群。 */
data class MigrateDomainRow(val domain: String, val name: String, val project: String, val chats: Int, val notifies: Int, val stars: Int)

data class MigrateRun(
    val id: String,
    val at: Long,
    val state: String,
    val counts: MigrateCounts,
    val total: Int,
    val applied: Int,
    val rolledBack: Int,
    val error: String?,
    val undoSteps: Int,
    val undoneAt: Long?,
) {
    /** 同协议 migrationRunLine。 */
    val line: String get() = when (state) {
        MIGRATE_APPLYING -> "写库中, 共 $total 步"
        MIGRATE_APPLIED -> "已迁: 写库 $applied/$total 步"
        MIGRATE_FAILED -> "第 ${applied + 1} 步失败 (${error ?: "未知原因"}), 已自动回滚 $rolledBack 步"
        else -> "已回滚 $rolledBack 步" + (error?.let { " (回滚停在: $it)" } ?: "")
    }
}

data class MigrateView(
    val steps: Int,
    val counts: MigrateCounts,
    val line: String,
    val byDomain: List<MigrateDomainRow>,
    val skipped: List<Pair<String, String>>,
    val runs: List<MigrateRun>,
) {
    /** 最近一次还能回滚的记录 (服务端回滚的就是它)。 */
    val undoable: MigrateRun? get() = runs.firstOrNull { it.undoSteps > 0 }
}

object ConvergeMigrate {
    private fun counts(o: JSONObject?) = MigrateCounts(o?.optInt("domains") ?: 0, o?.optInt("projects") ?: 0, o?.optInt("chats") ?: 0, o?.optInt("notifies") ?: 0, o?.optInt("stars") ?: 0)

    private fun objs(o: JSONObject?, key: String): List<JSONObject> {
        val arr = o?.optJSONArray(key) ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }
    }

    fun run(o: JSONObject): MigrateRun = MigrateRun(
        id = o.optString("id"),
        at = o.optLong("at"),
        state = o.optString("state"),
        counts = counts(o.optJSONObject("counts")),
        total = o.optInt("total"),
        applied = o.optInt("applied"),
        rolledBack = o.optInt("rolledBack"),
        error = o.optString("error").takeIf { it.isNotEmpty() },
        undoSteps = o.optInt("undoSteps"),
        undoneAt = o.optLong("undoneAt").takeIf { it > 0 },
    )

    /** 解析 GET 的回包; 没有 plan 返回 null (老服务端没有这个接口)。 */
    fun parse(body: JSONObject?): MigrateView? {
        val plan = body?.optJSONObject("plan") ?: return null
        return MigrateView(
            steps = plan.optJSONArray("steps")?.length() ?: 0,
            counts = counts(plan.optJSONObject("counts")),
            line = body.optString("line"),
            byDomain = objs(plan, "byDomain").map { MigrateDomainRow(it.optString("domain"), it.optString("name"), it.optString("project"), it.optInt("chats"), it.optInt("notifies"), it.optInt("stars")) },
            skipped = objs(plan, "skipped").map { it.optString("domain") to it.optString("why") },
            runs = objs(body, "runs").map(::run),
        )
    }

    /** 执行的请求体: 必须带 apply 与刚看到的步数。 */
    fun applyBody(steps: Int): JSONObject = JSONObject().put("apply", true).put("steps", steps)
}

/** 两端同一套文案 (同 Web ui/me/ConvergeMigrate.tsx): 三步 看计划 → 执行写库 → 回滚, 记录的状态字与次行。 */
object ConvergeMigrateText {
    const val POINT = "ui.settings.converge"
    const val DONE = "done"
    const val CURRENT = "current"
    const val TODO = "todo"
    const val ERROR = "error"
    val STEP_LABEL = mapOf(DONE to "完成", CURRENT to "进行中", TODO to "未开始", ERROR to "出错")
    val STATE = mapOf(MIGRATE_APPLYING to "写库中", MIGRATE_APPLIED to "已迁", MIGRATE_FAILED to "失败已回滚", MIGRATE_ROLLED_BACK to "已回滚")
    const val HOW = "每个域建成同工作区的新项目 (访问方式与成员同原项目), 群搬过去, 域的提醒下放到每个群 (群自己设过的不动), 星标改指新项目, 最后删掉空域。"

    /** (标题, 说明, 状态) 三行。 */
    fun flow(run: MigrateRun?, running: Boolean, steps: Int): List<Triple<String, String, String>> {
        val wrote = run != null && run.state != MIGRATE_ROLLED_BACK
        return listOf(
            Triple("看计划", if (steps > 0) "现在要写 $steps 步" else "没有要迁的域", DONE),
            Triple("执行写库", run?.line ?: "点 执行迁移 才写库", when { running -> CURRENT; run?.state == MIGRATE_FAILED -> ERROR; wrote -> DONE; else -> TODO }),
            Triple("回滚", if ((run?.undoSteps ?: 0) > 0) "可回滚 ${run!!.undoSteps} 步" else "没有可回滚的", when { run?.state == MIGRATE_ROLLED_BACK -> DONE; (run?.undoSteps ?: 0) > 0 -> CURRENT; else -> TODO }),
        )
    }

    private const val MINUTE = 60_000L
    private const val HOUR = 60 * MINUTE
    private const val DAY = 24 * HOUR

    private fun ago(at: Long, now: Long): String {
        val d = (now - at).coerceAtLeast(0)
        return when { d < MINUTE -> "刚刚"; d < HOUR -> "${d / MINUTE} 分钟前"; d < DAY -> "${d / HOUR} 小时前"; else -> "${d / DAY} 天前" }
    }

    fun runSub(r: MigrateRun, now: Long): String =
        "${ago(r.at, now)} · 域 ${r.counts.domains} 个 · 群 ${r.counts.chats} 个" + (r.undoneAt?.let { " · ${ago(it, now)}回滚" } ?: "")
}
