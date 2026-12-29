package com.hengxin.aioa.link

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.PowerManager
import com.hengxin.aioa.config.ConfigStore

// :link 读手机此刻的省电相关状态交给 LinkPower; 都是一次系统调用, 只在已有的唤醒与保活计时里读, 本身不制造唤醒
// fallback: 服务端确认送得到这台手机的兜底通道 (切点 link.power.fallback 的入参); 项目没有小米推送 SDK (也不接), 安卓不发 reg, 没有通道落到本机, 所以恒为空集, 深睡看门狗保持 5 分钟
class LinkPowerSense(
    private val context: Context,
    private val uiBound: () -> Boolean,
    private val fallback: () -> Set<FallbackChannel> = { emptySet() },
) {

    private val power = context.getSystemService(PowerManager::class.java)

    @Volatile
    private var last: PowerTier? = null

    fun state(): PowerState = PowerState(
        mode = ConfigStore.powerMode(context),
        saver = power.isPowerSaveMode,
        charging = charging(),
        screenOn = power.isInteractive,
        dozing = power.isDeviceIdleMode,
        fallbackReady = LinkPower.fallbackReady(fallback()),
        uiBound = uiBound(),
    )

    /** 当前策略; 档位变了记一次计数与一行日志。 */
    fun policy(): LinkPowerPolicy {
        val p = LinkPower.policy(state())
        val before = last
        if (before != p.tier) {
            last = p.tier
            if (before != null) {
                LinkStats.hit(LinkStats.Key.TIER_CHANGE)
                LinkLog.add(context, "省电档位: ${before.label} -> ${p.tier.label}")
            }
        }
        return p
    }

    fun describe(): String {
        val s = state()
        val p = LinkPower.policy(s)
        return "模式=${s.mode.label} 档位=${p.tier.label} 看门狗=${p.watchdogMs / MS_PER_MIN}min 醒着保活=${p.awakePing} 断线测速=${p.optimizeOnDrop} " +
            "维护=${p.maintain} 后台退避上限=${p.bgBackoffCapMs / MS_PER_SEC}s (省电模式=${s.saver} 充电=${s.charging} 亮屏=${s.screenOn} 深睡=${s.dozing} " +
            "兜底=${fallback().joinToString("+") { it.key }.ifEmpty { "无" }})"
    }

    private fun charging(): Boolean {
        val battery = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return false
        return battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
    }

    private companion object {
        const val MS_PER_SEC = 1000L
        const val MS_PER_MIN = 60_000L
    }
}
