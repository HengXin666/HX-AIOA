package com.hengxin.aioa.link

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.hengxin.aioa.Constants
import com.hengxin.aioa.R
import com.hengxin.aioa.net.Api
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile

/** 一个插件要手机盯的地点 (GET /sense 的一项, protocol/src/v1/sense.ts)。 */
data class SenseFence(val id: String, val lat: Double, val lon: Double, val r: Float)
data class SensePlan(val plugin: String, val name: String, val fences: List<SenseFence>, val pressure: Boolean, val view: String, val call: String)

/**
 * 手机感知 (#223): 按服务端给的要求注册地理围栏 (系统 LocationManager 托管, 不依赖谷歌服务, 不常驻定位)。
 * 每个插件要用户单独允许: 第一次见到就发一条通知问, 允许后到 App 里申请定位权限 (含后台); 不允许就不再问。
 * 计划, 决定与已注册的围栏存文件; UI 进程 (允许) 与 :link 进程 (同步, 注册) 都会写, 改文件时拿文件锁。
 */
object Sense {
    private const val FILE = "sense.json"
    private const val LOCK = "sense.lock"
    private const val K_PLANS = "plans"
    private const val K_DECIDED = "decided"
    private const val K_ASKED = "asked"
    private const val K_ON = "on"
    const val EXTRA_PLUGIN = "plugin"
    const val EXTRA_FENCE = "fence"
    private const val URI_SCHEME = "aioa-sense"
    private const val ALLOW = "allow"
    private const val DENY = "deny"

    /** 重拉要求 (连上时, 收到 sense_sync 时) 再套用; 在后台线程调。 */
    fun sync(context: Context) {
        val body = Api.call(context, "GET", listOf(Constants.SENSE_API)).body ?: return
        val items = body.optJSONArray("items") ?: JSONArray()
        locked(context) { st -> st.put(K_PLANS, items) }
        apply(context)
    }

    /** 按存的计划与决定重新注册围栏, 还没问过的插件发通知问。 */
    fun apply(context: Context) {
        val st = locked(context) { it }
        val lm = context.getSystemService(LocationManager::class.java)
        st.optJSONArray(K_ON)?.let { on -> (0 until on.length()).forEach { i -> runCatching { lm.removeProximityAlert(fencePending(context, on.getJSONObject(i).getString(EXTRA_PLUGIN), on.getJSONObject(i).getString(EXTRA_FENCE))) } } }
        val decided = st.optJSONObject(K_DECIDED) ?: JSONObject()
        val asked = st.optJSONObject(K_ASKED) ?: JSONObject()
        val on = JSONArray()
        for (p in plans(st)) {
            when (decided.optString(p.plugin)) {
                ALLOW -> if (granted(context)) p.fences.forEach { f ->
                    // 权限检查与注册之间可能被撤: 撤了就当没注册
                    if (runCatching { lm.addProximityAlert(f.lat, f.lon, f.r, -1, fencePending(context, p.plugin, f.id)) }.isSuccess) on.put(JSONObject().put(EXTRA_PLUGIN, p.plugin).put(EXTRA_FENCE, f.id))
                }
                DENY -> Unit
                else -> if (!asked.optBoolean(p.plugin)) ask(context, p)
            }
        }
        locked(context) { s ->
            s.put(K_ON, on)
            plans(st).filter { decided.optString(it.plugin).isEmpty() }.forEach { s.getOrCreate(K_ASKED).put(it.plugin, true) }
        }
    }

    /** 用户在通知或 App 里做了决定。 */
    fun decide(context: Context, plugin: String, allow: Boolean) {
        locked(context) { it.getOrCreate(K_DECIDED).put(plugin, if (allow) ALLOW else DENY) }
        NotifyKit.cancel(context, TAG + plugin, Constants.NOTIFY_ID_SENSE)
    }

    fun plan(context: Context, plugin: String): SensePlan? = plans(locked(context) { it }).firstOrNull { it.plugin == plugin }

    fun granted(context: Context): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun ask(context: Context, p: SensePlan) {
        val allow = PendingIntent.getActivity(
            context, (TAG + p.plugin).hashCode(),
            Intent().setClassName(context, NotifyKit.UI_ACTIVITY).putExtra(Constants.EXTRA_SENSE_ALLOW, p.plugin).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val deny = PendingIntent.getBroadcast(
            context, (TAG + p.plugin).hashCode(),
            Intent(Constants.ACTION_SENSE_DENY).setClass(context, SenseReceiver::class.java).putExtra(EXTRA_PLUGIN, p.plugin),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val text = context.getString(R.string.sense_ask_text, p.fences.size)
        val b = NotifyKit.builder(context, Channels.plugin(context, null, p.name), R.drawable.ic_stat_app)
            .setContentTitle(context.getString(R.string.sense_ask_title, p.name))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setContentIntent(allow)
            .setAutoCancel(true)
            .addAction(0, context.getString(R.string.sense_allow), allow)
            .addAction(0, context.getString(R.string.sense_deny), deny)
        NotifyKit.post(context, TAG + p.plugin, Constants.NOTIFY_ID_SENSE, b.build())
    }

    // data 用 插件/地点 拼的地址, 每个围栏的 PendingIntent 各不相同; 注册与撤掉用同一个
    private fun fencePending(context: Context, plugin: String, fence: String): PendingIntent {
        val intent = Intent(Constants.ACTION_SENSE_FENCE).setClass(context, SenseReceiver::class.java)
            .setData(Uri.parse("$URI_SCHEME:${Uri.encode(plugin)}/${Uri.encode(fence)}"))
            .putExtra(EXTRA_PLUGIN, plugin).putExtra(EXTRA_FENCE, fence)
        // 系统要往里塞 KEY_PROXIMITY_ENTERING, 必须可变
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun plans(st: JSONObject): List<SensePlan> {
        val a = st.optJSONArray(K_PLANS) ?: return emptyList()
        return (0 until a.length()).mapNotNull { i ->
            runCatching {
                val o = a.getJSONObject(i)
                val s = o.getJSONObject("spec")
                val f = s.getJSONArray("fences")
                val fences = (0 until f.length()).map { j -> f.getJSONObject(j).let { SenseFence(it.getString("id"), it.getDouble("lat"), it.getDouble("lon"), it.getDouble("r").toFloat()) } }
                SensePlan(o.getString(EXTRA_PLUGIN), o.optString("name"), fences, s.optBoolean("pressure"), s.getString("view"), s.getString("call"))
            }.getOrNull()
        }
    }

    private fun JSONObject.getOrCreate(k: String): JSONObject = optJSONObject(k) ?: JSONObject().also { put(k, it) }

    // 读改写互斥: UI 进程 (允许) 与 :link 进程 (同步) 用同一把文件锁; block 改了就写回
    private fun locked(context: Context, block: (JSONObject) -> Unit): JSONObject =
        RandomAccessFile(File(context.filesDir, LOCK), "rw").use { lock ->
            lock.channel.lock().use {
                val f = File(context.filesDir, FILE)
                val st = runCatching { JSONObject(f.readText()) }.getOrDefault(JSONObject())
                val before = st.toString()
                block(st)
                if (st.toString() != before) File(context.filesDir, "$FILE.tmp").apply { writeText(st.toString()) }.renameTo(f)
                st
            }
        }

    private const val TAG = "sense:"
}
