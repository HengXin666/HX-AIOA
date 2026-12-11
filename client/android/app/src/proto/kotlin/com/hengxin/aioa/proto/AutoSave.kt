package com.hengxin.aioa.proto

/** 改了就存的状态 (#201 #586): saved 是服务端认了的值, sending 是最后一次发出的值, failed 是它的失败原因。
 *  只有最后一次的回应改 saved 与 failed (#602): 快拨两下时先发那次的回应可能后到。 */
data class AutoSave<T>(val saved: T, val sending: T? = null, val failed: String = "") {
    /** 服务端最终会是的值: 还有请求在路上就是最后发的那次; 拨回已存的值时它不等于 saved, 也要发一次盖掉在路上的。 */
    val target: T get() = sending ?: saved

    fun send(next: T): AutoSave<T> = copy(sending = next)

    fun done(next: T, err: String?): AutoSave<T> = when {
        next != sending -> this
        err == null -> AutoSave(next)
        else -> copy(sending = null, failed = err)
    }
}
