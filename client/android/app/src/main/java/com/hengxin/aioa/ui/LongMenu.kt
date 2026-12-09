package com.hengxin.aioa.ui

import com.hengxin.aioa.kit.Capsule
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.text.AnnotatedString

/** 复制并 Toast 提示 */
fun copyTo(context: Context, clip: ClipboardManager, text: String, what: String) {
    clip.setText(AnnotatedString(text))
    Capsule.show("已复制$what")
}

/** 用浏览器打开链接 */
fun openUrl(context: Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
