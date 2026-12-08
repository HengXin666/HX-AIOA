package com.hengxin.aioa.ui.ctx

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalContext
import com.hengxin.aioa.kit.Capsule
import com.hengxin.aioa.kit.CodeBlock
import com.hengxin.aioa.kit.KitActions
import com.hengxin.aioa.kit.KitButton
import com.hengxin.aioa.kit.KitPage
import com.hengxin.aioa.kit.KitTone

/** 一句话接入的结果 (#534): 只给 "严格按照 <url> 把我配置" 这一句和复制; 里面带凭据, 关掉后不能再看, 复制时标为敏感内容。 */
@Composable
fun CtxIssuedPage(name: String, kindTitle: String, line: String, onDone: () -> Unit) {
    val context = LocalContext.current
    KitPage("已生成: $name", subtitle = kindTitle, onBack = onDone) {
        CodeBlock(line, lineNumbers = false, wrap = true)
        KitActions(listOf(KitButton("复制", KitTone.Primary, icon = "copy") { done -> copySecret(context, line); done() }))
    }
}

private fun copySecret(context: Context, text: String) {
    val clip = ClipData.newPlainText(CTX_TITLE, text)
    clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
    Capsule.show("已复制")
}
