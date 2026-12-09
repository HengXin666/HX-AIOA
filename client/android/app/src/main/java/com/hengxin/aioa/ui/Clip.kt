package com.hengxin.aioa.ui

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import com.hengxin.aioa.kit.KIT_COPIED
import com.hengxin.aioa.kit.kitToast

// 不在 Compose 里的复制 (Activity, 动作回包, 菜单函数) 走这里; Compose 里用 kit 的 KitCopy / rememberKitCopy (#549)。tools/check-feedback.ts 只放过本文件写系统剪贴板。
/** 只写剪贴板不提示 (提示由调用方给, 或交给 KitCopy); sensitive 时剪贴板预览不显示 (含密钥的接入语) */
fun clipWrite(context: Context, text: String, sensitive: Boolean = false) {
    val clip = ClipData.newPlainText("HX-AIOA", text)
    if (sensitive) clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
}

/** 复制并 toast, 与 Web kitCopy 同 */
fun clipCopy(context: Context, text: String, ok: String = KIT_COPIED, sensitive: Boolean = false) {
    clipWrite(context, text, sensitive)
    kitToast(ok)
}
