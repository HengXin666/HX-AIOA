package com.hengxin.aioa.link

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.hengxin.aioa.Constants
import com.hengxin.aioa.data.GroupTitles
import com.hengxin.aioa.data.MessageDb
import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.proto.ServerFrame
import com.hengxin.aioa.proto.toMsg
import org.json.JSONArray
import org.json.JSONObject

/**
 * 通知演示 (#1208, 只在 debug 包): 用一组固定的 ev 帧走真实的 Notifier.event, 给模拟器截图与清理计数用。
 * adb shell am broadcast -a com.hengxin.aioa.debug.NOTIFY_SHOT -n com.hengxin.aioa/.link.NotifyShotReceiver --es scene all
 * 场景: burst (同群连发 5 条 + 1 条 @所有人), running (云 Agent 正在回复, 进行中), done (回复完成长文), report, github, alert, link (常驻连接), all。
 * 只调 Notifier 的公开入口, main 上也能编译, 改前改后用同一份。
 */
class NotifyShotReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        Channels.create(app)
        GroupTitles.write(app, mapOf(GROUP to "周末饭搭子"))
        val scene = intent.getStringExtra(EXTRA_SCENE) ?: ALL
        val n = notifier ?: Notifier(app, MessageDb.get(app)).also { notifier = it }
        val now = System.currentTimeMillis()
        val list = if (scene == ALL) SCENES else listOf(scene)
        val pending = goAsync()
        Thread {
            try {
                list.forEach { play(app, n, it, now) }
            } finally {
                pending.finish()
            }
        }.start()
    }

    private fun play(context: Context, n: Notifier, scene: String, now: Long) {
        if (scene == LINK) return NotifyKit.post(context, null, Constants.NOTIFY_ID_LINK, n.linkNotification())
        frames(scene, now).forEach { o ->
            val ev = (Frames.parse(JSONObject().put("t", "ev").put("ev", o).toString()) as ServerFrame.Ev).ev
            val msg = ev.toMsg()
            MessageDb.get(context).insert(msg)
            n.event(ev, msg, loud = true)
            Thread.sleep(GAP_MS)
        }
    }

    private fun frames(scene: String, now: Long): List<JSONObject> = when (scene) {
        "burst" -> BURST.mapIndexed { i, (who, text) ->
            ev("demo-msg-$i", 9000L + i, now + i, "event", src(who, "user"), JSONObject().put("text", text))
                .put("channel", GROUP).also { if (i == BURST.size - 1) it.put("mentions", JSONArray().put("all")) }
        }
        "running" -> listOf(ev("demo-run", 9100, now, "event", PLUGIN_SRC, JSONObject()
            .put("title", "云 Agent 「Codex」正在回复 \"帮我把安卓推送优化一下, 推送太大了, 而且有的一直顶置也清理不掉, 要小而克制\"")
            .put("live", JSONObject().put("ongoing", true).put("silent", true))).put("channel", PLUGIN_CH))
        "done" -> listOf(ev("demo-done", 9101, now, "event", PLUGIN_SRC, JSONObject()
            .put("title", "云 Agent 「Hark」回复了")
            .put("summary", LONG)
            .put("live", JSONObject().put("ongoing", false))).put("channel", PLUGIN_CH)
            .put("actions", JSONArray().put(JSONObject().put("id", "open").put("label", "打开").put("url", "https://example.com"))))
        "report" -> listOf(ev("demo-report", 9102, now, "report", src("日报 Agent", "agent"), JSONObject().put("title", "今日日报 12-24").put("summary", LONG)))
        "github" -> listOf(ev("demo-gh", 9103, now, "event", JSONObject().put("id", "github").put("name", "GitHub").put("type", "github"),
            JSONObject().put("title", "[HengXin666/HX-AIOA] PR #1209 fix(android): 通知小而克制").put("summary", LONG)))
        "alert" -> listOf(ev("demo-alert", 9104, now, "event", src("探针 vps", "probe"),
            JSONObject().put("title", "vps 磁盘使用率 97%").put("summary", "根分区剩余 1.2 GB, 预计 2 小时内写满").put("severity", "critical")))
        else -> emptyList()
    }

    private fun ev(id: String, seq: Long, ts: Long, kind: String, source: JSONObject, data: JSONObject) =
        JSONObject().put("id", id).put("seq", seq).put("ts", ts).put("kind", kind).put("source", source).put("data", data)

    private fun src(name: String, type: String) = JSONObject().put("id", "demo:$name").put("name", name).put("type", type)

    companion object {
        private const val EXTRA_SCENE = "scene"
        private const val ALL = "all"
        private const val LINK = "link"
        // 系统对同一个 App 的提醒限流 (约 1 秒一次), 间隔短了后面的会被系统吞掉, 量不准
        private const val GAP_MS = 1500L
        private const val GROUP = "demo-group"
        private const val PLUGIN_CH = "demo:plugin-cloud-agent"
        private val PLUGIN_SRC = JSONObject().put("id", "plugin:cloud-agent").put("name", "云 Agent").put("type", "plugin")
        private val SCENES = listOf(LINK, "burst", "running", "done", "report", "github", "alert")
        private val BURST = listOf(
            "小明" to "今晚谁去吃饭",
            "小红" to "我去, 七点楼下",
            "小明" to "好, 叫上阿强",
            "阿强" to "我晚点到, 先点菜",
            "小红" to "那我先占位置",
            "小明" to "@所有人 七点准时楼下集合",
        )
        private val LONG = "这次把安卓通知改小了: 插件卡不再常驻, 能滑掉也能一键清; 同群连发只弹一次横幅, 后面的静默更新; 报告与 GitHub 的展开正文截到三四行; " +
            "补拉超限的结束态不再丢掉, 断线很久也不会留下永远挂着的正在回复; 常驻连接通知也能滑掉了。严重告警, 要我处理, Agent 待确认, @ 我与待办提醒照旧弹。" +
            "实测在模拟器上对比了改前改后的通知栏截图与全部清除后的剩余条数。"

        @Volatile private var notifier: Notifier? = null
    }
}
