package com.hengxin.aioa.proto

// 外接令牌 (#266) 里 App 与桌面单测共用的常量: 机器人 id 前缀与实例设置 (只有主人能读写 /settings)
object CtxKeys {
    const val MENTION_PREFIX = "ctx:"
    const val SETTING_ISSUER_PREFIX = "ctxIssuerPrefix"
    const val SETTING_TTL = "ctxTtlDays"
    const val TTL_DEFAULT_DAYS = 90
    const val TTL_MAX_DAYS = 365

    /** 默认有效期菜单的档位。 */
    val TTL_CHOICES = listOf(7, 30, TTL_DEFAULT_DAYS, 180, TTL_MAX_DAYS)
}

/** 实例设置: 机器人名字带不带颁发者前缀, 新令牌默认有效期 (天)。 */
data class CtxInstance(val prefix: Boolean = false, val ttlDays: Int = CtxKeys.TTL_DEFAULT_DAYS) {
    /** 菜单档位, 当前值不在档位里 (Web 或旧版本设的) 也列出来。 */
    fun ttlChoices(): List<Int> = (CtxKeys.TTL_CHOICES + ttlDays).distinct().sorted()

    companion object {
        /** 按服务端颁发时的读法: 前缀只有显式 true 才开 (#661, 协议 ctxPrefixOn); 有效期是正数就取整夹到 1..365, 否则按默认。 */
        fun of(prefix: Any?, ttl: Any?): CtxInstance {
            val n = when (ttl) {
                is Number -> ttl.toDouble()
                is String -> ttl.trim().toDoubleOrNull()
                else -> null
            }
            val days = if (n != null && n.isFinite() && n > 0) n.toInt().coerceIn(1, CtxKeys.TTL_MAX_DAYS) else CtxKeys.TTL_DEFAULT_DAYS
            return CtxInstance(prefix == true, days)
        }

        fun ttlLabel(days: Int): String = "$days 天"
    }
}
