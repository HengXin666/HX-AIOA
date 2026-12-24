package com.hengxin.aioa.ui

import android.content.Context

/** 菜单里的复制: 复制并 toast (#549) */
fun copyTo(context: Context, text: String, what: String) = clipCopy(context, text, "已复制$what")

