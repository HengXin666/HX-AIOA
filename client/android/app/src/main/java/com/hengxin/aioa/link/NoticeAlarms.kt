package com.hengxin.aioa.link

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import com.hengxin.aioa.Constants
import org.json.JSONObject
import java.io.File

/**
 * 插件的定时本机提醒 (#223, data.remind): 收到就排本机闹钟, 到点画成通知卡, 断网也弹; 同一事件再来就改期, 撤回就撤掉。
 * 只在 :link 进程里读写 (通知层, 闹钟广播, 开机补挂), 不跨进程, 用对象锁即可。
 */
object NoticeAlarms {
    private const val FILE = "notice_alarms.json"
    private const val EXTRA_ID = "id"
    private const val URI_SCHEME = "aioa-notice"
    private const val K_AT = "at"
    private const val K_CARD = "card"
    // 本地最多挂这么多个, 多了丢最远的
    private const val MAX_PLANS = 64

    /** 排上 (或改期); 已经到点的直接画, 过点太久的 (断网很久才补拉到) 不再弹。 */
    fun plan(context: Context, at: Long, card: NoticeCard, notifier: LiveNotifier) {
        val now = System.currentTimeMillis()
        if (at <= now) {
            cancel(context, card.id)
            if (now - at <= Constants.REPLAY_NOTIFY_MAX_AGE_MS) notifier.post(card, loud = true)
            return
        }
        synchronized(this) {
            val all = load(context)
            all.put(card.id, JSONObject().put(K_AT, at).put(K_CARD, card.toJson()))
            trim(context, all)
            save(context, all)
        }
        schedule(context, card.id, at)
    }

    fun cancel(context: Context, id: String) {
        synchronized(this) {
            val all = load(context)
            if (all.remove(id) == null) return
            save(context, all)
        }
        context.getSystemService(AlarmManager::class.java).cancel(pending(context, id))
    }

    /** 到点: 取出并删掉这一条, 返回要画的卡。 */
    fun take(context: Context, id: String): NoticeCard? = synchronized(this) {
        val all = load(context)
        val o = all.optJSONObject(id) ?: return null
        all.remove(id)
        save(context, all)
        runCatching { NoticeCard.parse(o.getJSONObject(K_CARD)) }.getOrNull()
    }

    /** 开机, 升级, 精确闹钟权限变化后按存的计划补挂。 */
    fun restore(context: Context) {
        val all = synchronized(this) { load(context) }
        all.keys().forEach { id -> schedule(context, id, all.getJSONObject(id).optLong(K_AT)) }
    }

    private fun schedule(context: Context, id: String, at: Long) {
        val am = context.getSystemService(AlarmManager::class.java)
        val pi = pending(context, id)
        val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        // 没有精确闹钟权限, 或检查后被撤掉: 退成不精确的 (打盹时也会唤醒, 可能晚几分钟)
        runCatching { if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) }
            .onFailure { runCatching { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi) } }
    }

    // data 用事件 id 拼的地址, 每条提醒的 PendingIntent 各不相同
    private fun pending(context: Context, id: String): PendingIntent {
        val intent = Intent(context, NoticeAlarmReceiver::class.java).setAction(Constants.ACTION_NOTICE_ALARM).setData(Uri.parse("$URI_SCHEME:${Uri.encode(id)}")).putExtra(EXTRA_ID, id)
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun idOf(intent: Intent): String? = intent.getStringExtra(EXTRA_ID)

    private fun trim(context: Context, all: JSONObject) {
        val ids = all.keys().asSequence().toList().sortedBy { all.getJSONObject(it).optLong(K_AT) }
        ids.drop(MAX_PLANS).forEach { id ->
            all.remove(id)
            context.getSystemService(AlarmManager::class.java).cancel(pending(context, id))
        }
    }

    private fun load(context: Context): JSONObject = runCatching { JSONObject(File(context.filesDir, FILE).readText()) }.getOrDefault(JSONObject())

    private fun save(context: Context, all: JSONObject) {
        val tmp = File(context.filesDir, "$FILE.tmp")
        runCatching {
            tmp.writeText(all.toString())
            tmp.renameTo(File(context.filesDir, FILE))
        }
    }
}

/** 插件定时提醒到点 (:link 进程): 画成通知卡, 带按钮。 */
class NoticeAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = NoticeAlarms.idOf(intent) ?: return
        val card = NoticeAlarms.take(context, id) ?: return
        LiveNotifier(context).post(card, loud = true)
    }
}
