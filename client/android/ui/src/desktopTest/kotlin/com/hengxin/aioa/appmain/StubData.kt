// 截图测试里代替 App 主源码 data/Me.kt 与 StartTrace 的假件 (APP_MAIN_SHOTS 之外摸安卓的部分)
package com.hengxin.aioa.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

object Me {
    const val FALLBACK_NAME = "我"
    var uid: String? = "u1"
    var name: String? = "HX"
    val label: String get() = name ?: FALLBACK_NAME
    var avatar: String? = null
    private val _face = MutableStateFlow<String?>(null)
    val face: StateFlow<String?> = _face
}

object StartTrace { fun shown(seq: Long, text: String) {} }
