package com.hengxin.aioa.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import com.hengxin.aioa.config.AppConfig
import com.hengxin.aioa.config.Auth
import com.hengxin.aioa.config.ConfigStore
import com.hengxin.aioa.ui.PushGuideStore
import com.hengxin.aioa.update.ReleaseNotes
import com.hengxin.aioa.update.Updater

/**
 * 连接实测的登录入口 (#1381, 只在 debug 包): 写服务端地址并账号密码登录, 结果打到 logcat 的 WsShot 标签
 * adb shell am broadcast -a com.hengxin.aioa.debug.WS_SHOT_LOGIN -n com.hengxin.aioa/.debug.WsShotReceiver --es server .. --es name .. --es password ..
 * 推送引导与更新公告标成看过, 免得弹层盖住首页的离线条
 */
class WsShotReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext
        val server = intent.getStringExtra(EXTRA_SERVER).orEmpty()
        val name = intent.getStringExtra(EXTRA_NAME).orEmpty()
        val password = intent.getStringExtra(EXTRA_PASSWORD).orEmpty()
        val pending = goAsync()
        Thread {
            try {
                ConfigStore.save(app, AppConfig(server))
                PushGuideStore.markSeen(app)
                ReleaseNotes.markShown(app, Updater(app).currentVersion())
                val r = Auth.login(app, server, name, password)
                Log.i(TAG, r.session?.let { "login ok ${it.name}" } ?: "login fail ${r.error}")
            } finally {
                pending.finish()
            }
        }.start()
    }

    companion object {
        private const val TAG = "WsShot"
        private const val EXTRA_SERVER = "server"
        private const val EXTRA_NAME = "name"
        private const val EXTRA_PASSWORD = "password"
    }
}
