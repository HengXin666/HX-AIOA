package com.hengxin.aioa.proto

/** 改了就存的状态 (#201 #586): saved 是服务端认了的值, sending 是最后一次发出的值, failed 是它的失败原因。 */
data class AutoSave<T>(val saved: T, val sending: T? = null, val failed: String = "") {
    fun send(next: T): AutoSave<T> = copy(sending = next)

    fun done(next: T, err: String?): AutoSave<T> =
        AutoSave(if (err == null) next else saved, if (sending == next) null else sending, err.orEmpty())
}
