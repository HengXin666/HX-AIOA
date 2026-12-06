package com.hengxin.aioa.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** 当前账号 id 与昵称: 每次连上时由 welcome 带来并记下, 两个进程各自读写同一份; 用于认出自己发的消息和显示自己的名字。 */
object Me {
    private const val PREFS = "me"
    private const val K_UID = "uid"
    private const val K_NAME = "name"
    private const val K_AVATAR = "avatar"
    // 没有账号昵称时自己的显示名
    const val FALLBACK_NAME = "我"

    @Volatile
    var uid: String? = null
        private set

    @Volatile
    var name: String? = null
        private set

    val label: String get() = name ?: FALLBACK_NAME

    /** 自己的头像 id (侧栏账号头用, #139); 账号页拉到或换了头像时记下。 */
    @Volatile
    var avatar: String? = null
        private set

    private val _face = MutableStateFlow<String?>(null)

    /** 自己的头像 id, 只认账号上的 (旧版设置里那张由服务端启动时搬到账号上, #462); 没有为 null (画中性人形)。 */
    val face: StateFlow<String?> = _face

    private fun refresh() {
        _face.value = avatar
    }

    /** 账号上的头像 (welcome 帧的 user.avatar, 账号页, 换头像时); null 表示账号上没有。 */
    fun setAvatar(context: Context, id: String?) {
        if (id == avatar) return
        avatar = id
        refresh()
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(K_AVATAR, id).apply()
    }

    fun load(context: Context) {
        val p = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        uid = p.getString(K_UID, null)
        name = p.getString(K_NAME, null)
        avatar = p.getString(K_AVATAR, null)
        refresh()
    }

    fun set(context: Context, value: String?, display: String? = null) {
        val nextName = display ?: name
        if ((value == null || value == uid) && nextName == name) return
        if (value != null) uid = value
        name = nextName
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(K_UID, uid).putString(K_NAME, name).apply()
    }
}
