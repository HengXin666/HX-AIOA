package com.hengxin.aioa.ui

import android.content.Context
import android.content.Intent
import android.net.Uri

/** 菜单里的复制: 复制并 toast (#549) */
fun copyTo(context: Context, text: String, what: String) = clipCopy(context, text, "已复制$what")

/** 用浏览器打开链接 */
fun openUrl(context: Context, url: String) {
    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}
