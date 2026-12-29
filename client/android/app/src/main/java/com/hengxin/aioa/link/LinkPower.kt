package com.hengxin.aioa.link

import com.hengxin.aioa.Constants

// 省电策略 (切点 link.power.policy 的 core:link-power): 纯函数, 不碰 Android 类; 由手机状态定档位, 再查表得 :link 怎么保活

/** 设置里的省电模式, key 落盘。 */
enum class PowerMode(val key: String, val label: String) {
    AUTO("auto", "自动"),
    ALWAYS("always", "总是"),
    OFF("off", "关");

    companion object {
        val DEFAULT = AUTO
        fun of(key: String?): PowerMode = entries.firstOrNull { it.key == key } ?: DEFAULT
    }
}

enum class PowerTier(val label: String) {
    CHARGING("充电"),
    NORMAL("正常"),
    IDLE("深睡"),
    SAVER("省电"),
}

/** 维护 (检查更新, 刷新订阅) 搭哪些唤醒: 任何已有唤醒, 或只在亮屏时。 */
enum class MaintainOn { ANY_WAKE, SCREEN_ON }

/** 服务端的兜底推送通道 (表照抄协议 DELIVERY_CHANNELS, 单测核对); here = 推送落到这台手机的 AIOA, 只有这种能替断着的长连接。今天安卓 App 没有任何一项能进通道集。 */
enum class FallbackChannel(val key: String, val here: Boolean) {
    // 协议上 regId 由本机经 reg 上报, 系统通道送进本 App; 但项目没有小米推送 SDK (也不接), 安卓不发 reg, 它永远不会在通道集里, 留这一项只为对上协议
    MIPUSH("mipush", true),
    // 进用户的微信, 不唤醒 :link, 服务端也不知道微信在哪台设备
    WXPUSHER("wxpusher", false),
    // 浏览器订阅, 安卓 App 没有
    WEBPUSH("webpush", false),
}

/** 档位的输入; fallbackReady = 连接断着时服务端有别的通道能及时把推送送到这台手机, 由 [LinkPower.fallbackReady] 算。 */
data class PowerState(
    val mode: PowerMode = PowerMode.DEFAULT,
    val saver: Boolean = false,
    val charging: Boolean = false,
    val screenOn: Boolean = true,
    val dozing: Boolean = false,
    val fallbackReady: Boolean = false,
    val uiBound: Boolean = false,
)

data class LinkPowerPolicy(
    val tier: PowerTier,
    /** 看门狗闹钟间隔, 也是深睡时推送的最大延迟。 */
    val watchdogMs: Long,
    /** CPU 醒着时空闲 80 秒发文本 ping 保住连接。 */
    val awakePing: Boolean,
    /** 长连接异常断开 (不是空闲回收) 时测速换节点。 */
    val optimizeOnDrop: Boolean,
    val maintain: MaintainOn,
    /** App 不在前台时重连退避的上限。 */
    val bgBackoffCapMs: Long,
)

object LinkPower {
    const val POINT = "link.power.policy"
    const val FALLBACK_POINT = "link.power.fallback"

    private data class Row(
        val watchdogMs: Long,
        val fallbackWatchdogMs: Long,
        val awakePing: Boolean,
        val optimizeOnDrop: Boolean,
        val maintain: MaintainOn,
        val bgBackoffCapMs: Long,
    )

    private val NORMAL_ROW = Row(
        Constants.WATCHDOG_INTERVAL_MS, Constants.WATCHDOG_INTERVAL_MS, awakePing = true, optimizeOnDrop = true,
        maintain = MaintainOn.ANY_WAKE, bgBackoffCapMs = Constants.RECONNECT_BG_MAX_MS,
    )

    private val TABLE: Map<PowerTier, Row> = mapOf(
        PowerTier.CHARGING to NORMAL_ROW,
        PowerTier.NORMAL to NORMAL_ROW,
        PowerTier.IDLE to Row(
            Constants.WATCHDOG_INTERVAL_MS, Constants.WATCHDOG_IDLE_FALLBACK_MS, awakePing = false, optimizeOnDrop = true,
            maintain = MaintainOn.SCREEN_ON, bgBackoffCapMs = Constants.RECONNECT_SAVE_MAX_MS,
        ),
        PowerTier.SAVER to Row(
            Constants.WATCHDOG_SAVER_MS, Constants.WATCHDOG_SAVER_FALLBACK_MS, awakePing = false, optimizeOnDrop = false,
            maintain = MaintainOn.SCREEN_ON, bgBackoffCapMs = Constants.RECONNECT_SAVE_MAX_MS,
        ),
    )

    /** 充电不省; 关了省电模式一律正常; 选了总是, 或自动下系统省电开着且熄屏, 是省电 (亮屏时人在用, 推送不能晚); 熄屏且系统进了深睡是深睡。 */
    fun tier(s: PowerState): PowerTier = when {
        s.charging -> PowerTier.CHARGING
        s.mode == PowerMode.OFF -> PowerTier.NORMAL
        s.mode == PowerMode.ALWAYS || (s.saver && !s.screenOn) -> PowerTier.SAVER
        !s.screenOn && s.dozing -> PowerTier.IDLE
        else -> PowerTier.NORMAL
    }

    /** 界面绑着 :link 时连接是界面在用的那条, 醒着的保活一律照发, 不然空闲 100 秒就被边缘回收。 */
    fun policy(s: PowerState): LinkPowerPolicy {
        val tier = tier(s)
        val row = TABLE.getValue(tier)
        return LinkPowerPolicy(
            tier = tier,
            watchdogMs = if (s.fallbackReady) row.fallbackWatchdogMs else row.watchdogMs,
            awakePing = row.awakePing || s.uiBound,
            optimizeOnDrop = row.optimizeOnDrop,
            maintain = row.maintain,
            bgBackoffCapMs = row.bgBackoffCapMs,
        )
    }

    /** 切点 link.power.fallback 的 core:link-fallback: ready 是服务端确认送得到这台手机的通道, 有一个落到本 App 才算有兜底; 今天入参恒为空集, 结果恒为否, 这里是以后真有落到本机的通道时唯一的计入处。 */
    fun fallbackReady(ready: Set<FallbackChannel>): Boolean = ready.any { it.here }

    /** 空闲被边缘回收是常态不是节点坏了, 任何档位都不测速; 真断线才按档位决定。 */
    fun optimizeOnDrop(p: LinkPowerPolicy, reclaimed: Boolean): Boolean = !reclaimed && p.optimizeOnDrop

    /** 这次唤醒要不要顺带跑维护。 */
    fun maintainNow(p: LinkPowerPolicy, screenOn: Boolean): Boolean = p.maintain == MaintainOn.ANY_WAKE || screenOn
}
