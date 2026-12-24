package com.hengxin.aioa.ui

import android.content.Context
import com.hengxin.aioa.net.ApiCache
import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.chat.Avatars
import com.hengxin.hxui.IconRef
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// 自选图标上传 (#142): 复用头像接口 (PUT /avatars, 按内容哈希存, 重复上传不多写, 上限 64KB), 引用写 img:<id> (原色)。
// 图由 KitImagePicker 裁好压好 (#535, 1:1 WebP 256, 不再收 SVG); 仓库头像 (看板娘) 直接传。
object SpaceIconImport {
    private const val MAX_UPLOAD = 64 * 1024
    private const val PATH = ApiPaths.PATH_AVATARS
    private const val PNG = "image/png"

    /** 已经处理好的图 (PNG / WebP, 不超过上限) 直接上传, 返回头像 id; 仓库头像 (吉祥物) 当工作区图标时用 (#399)。 */
    suspend fun upload(context: Context, data: ByteArray): Result<String> = withContext(Dispatchers.IO) {
        runCatching { IconRef.IMG + uploadBytes(context, data) }
    }

    private fun uploadBytes(context: Context, data: ByteArray): String {
        require(data.size <= MAX_UPLOAD) { "图标压缩后还是太大" }
        val r = ApiCache.upload(context, listOf(PATH), data, if (data.isWebp()) "image/webp" else PNG)
        val id = r.body?.optString("id")?.ifEmpty { null } ?: error(r.error ?: "上传失败")
        Avatars.put(context, id, data)
        return id
    }

    private fun ByteArray.isWebp() = size > 12 && this[8] == 'W'.code.toByte() && this[9] == 'E'.code.toByte() && this[10] == 'B'.code.toByte() && this[11] == 'P'.code.toByte()
}
