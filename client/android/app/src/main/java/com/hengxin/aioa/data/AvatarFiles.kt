package com.hengxin.aioa.data

import android.content.Context
import com.hengxin.aioa.net.ApiCache
import com.hengxin.aioa.proto.ApiPaths
import java.io.File

/** 头像的磁盘缓存 (按内容哈希命名, 永不变): 界面进程与 :link 进程共用一个目录, 本地没有才下载一次。 */
object AvatarFiles {
    private const val DIR = "avatars"
    const val PATH = ApiPaths.PATH_AVATARS

    fun dir(context: Context): File = File(context.filesDir, DIR)

    fun file(context: Context, id: String): File = File(dir(context).apply { mkdirs() }, id)

    /** 头像原图字节: 磁盘有就读, 没有下载并存下; 下载失败 null。只在后台线程调用。 */
    fun bytes(context: Context, id: String): ByteArray? {
        val f = file(context, id)
        return if (f.exists()) f.readBytes() else ApiCache.bytes(context, listOf(PATH, id))?.also { f.writeBytes(it) }
    }
}
