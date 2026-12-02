package com.hengxin.aioa.link

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import com.hengxin.aioa.Constants
import com.hengxin.aioa.net.Api
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * 手机感知的广播 (:link 进程, #223): 进出围栏时读一次定位与气压, 调插件界面动作上报 (args 见 protocol SenseArgs);
 * 通知里点 "不允许"; App 里允许并拿到权限后让这里重新注册围栏。
 */
class SenseReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        val plugin = intent.getStringExtra(Sense.EXTRA_PLUGIN)
        val done = goAsync()
        thread {
            try {
                when (intent.action) {
                    Constants.ACTION_SENSE_DENY -> plugin?.let { Sense.decide(app, it, allow = false); Sense.apply(app) }
                    Constants.ACTION_SENSE_SYNC -> Sense.apply(app)
                    Constants.ACTION_SENSE_FENCE -> plugin?.let { report(app, it, intent) }
                }
            } finally {
                done.finish()
            }
        }
    }

    private fun report(context: Context, plugin: String, intent: Intent) {
        val fence = intent.getStringExtra(Sense.EXTRA_FENCE) ?: return
        val plan = Sense.plan(context, plugin) ?: return
        val enter = intent.getBooleanExtra(LocationManager.KEY_PROXIMITY_ENTERING, true)
        val args = JSONObject().put("fence", fence).put("enter", enter).put("ts", System.currentTimeMillis())
        locate(context)?.let { args.put("lat", it.latitude).put("lon", it.longitude).put("acc", it.accuracy.toDouble()) }
        if (plan.pressure) pressure(context)?.let { args.put("hpa", it.toDouble()) }
        val r = Api.call(context, "POST", listOf(Constants.PLUGIN_VIEW_API, plugin, plan.view), JSONObject().put("call", plan.call).put("args", args))
        LinkLog.add(context, "位置上报 $plugin/$fence ${if (enter) "进" else "出"}${r.error?.let { ": $it" }.orEmpty()}")
    }

    // 最近两分钟内的已知位置就用它; 否则 (安卓 11 起) 要一次当前位置, 最多等 LOCATE_WAIT_S 秒
    @SuppressLint("MissingPermission")
    private fun locate(context: Context): Location? {
        if (!Sense.granted(context)) return null
        val lm = context.getSystemService(LocationManager::class.java)
        val now = System.currentTimeMillis()
        val known = lm.getProviders(true).mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
        if (known != null && now - known.time <= FRESH_MS) return known
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return known
        val provider = listOf(LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER).firstOrNull { lm.isProviderEnabled(it) } ?: return known
        val latch = CountDownLatch(1)
        var got: Location? = null
        val pool = Executors.newSingleThreadExecutor()
        runCatching { lm.getCurrentLocation(provider, null, pool) { got = it; latch.countDown() } }
        latch.await(LOCATE_WAIT_S, TimeUnit.SECONDS)
        pool.shutdown()
        return got ?: known
    }

    // 读一次气压 (百帕); 没有气压计或等不到就不带
    private fun pressure(context: Context): Float? {
        val sm = context.getSystemService(SensorManager::class.java)
        val sensor = sm.getDefaultSensor(Sensor.TYPE_PRESSURE) ?: return null
        val latch = CountDownLatch(1)
        var hpa: Float? = null
        val l = object : SensorEventListener {
            override fun onSensorChanged(e: SensorEvent) {
                hpa = e.values.firstOrNull()
                latch.countDown()
            }

            override fun onAccuracyChanged(s: Sensor?, a: Int) = Unit
        }
        sm.registerListener(l, sensor, SensorManager.SENSOR_DELAY_NORMAL)
        latch.await(PRESSURE_WAIT_S, TimeUnit.SECONDS)
        sm.unregisterListener(l)
        return hpa
    }

    private companion object {
        const val FRESH_MS = 120_000L
        const val LOCATE_WAIT_S = 10L
        const val PRESSURE_WAIT_S = 3L
    }
}
