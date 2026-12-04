package com.hengxin.aioa.ui.ctx

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.net.Api
import com.hengxin.aioa.net.ApiReply
import com.hengxin.aioa.proto.Ctx
import com.hengxin.aioa.proto.CtxFilter
import com.hengxin.aioa.proto.CtxGrant
import com.hengxin.aioa.proto.CtxGrantCreate
import com.hengxin.aioa.proto.CtxGrantIssued
import com.hengxin.aioa.proto.CtxJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private const val API = "api/v1"
private const val HTTP_CONFLICT = 409
private const val GET = "GET"
private const val DELETE = "DELETE"

/** 设置页的外接令牌与过滤器接口 (账号登录态, 主人与子号各管各的); 明文令牌只在 issue 的返回里, 不落盘不打日志。 */
class CtxApi(private val context: Context) {
    private suspend fun call(method: String, segs: List<String>, body: org.json.JSONObject? = null): ApiReply =
        withContext(Dispatchers.IO) { Api.call(context, method, listOf(API) + segs, body) }

    private fun <T> ApiReply.toResult(conflict: String? = null, read: (org.json.JSONObject) -> T): Result<T> = when {
        error == null -> runCatching { read(body ?: org.json.JSONObject()) }
        code == HTTP_CONFLICT && conflict != null -> Result.failure(IllegalStateException(conflict))
        else -> Result.failure(IllegalStateException(error))
    }

    suspend fun grants(): Result<List<CtxGrant>> = call(GET, listOf(Ctx.SEG_GRANTS)).toResult { CtxJson.grants(it) }

    suspend fun issue(req: CtxGrantCreate): Result<CtxGrantIssued> =
        call("POST", listOf(Ctx.SEG_GRANTS), CtxJson.createJson(req)).toResult(NAME_TAKEN) { CtxJson.issued(it) ?: error(BAD_REPLY) }

    suspend fun revoke(id: String): Result<Unit> = call(DELETE, listOf(Ctx.SEG_GRANTS, id)).toResult { }

    suspend fun filters(): Result<List<CtxFilter>> = call(GET, listOf(Ctx.SEG_FILTERS)).toResult { CtxJson.filters(it) }

    suspend fun saveFilter(f: CtxFilter): Result<CtxFilter> =
        call("PUT", listOf(Ctx.SEG_FILTERS, f.id), CtxJson.filterJson(f)).toResult { b -> b.optJSONObject("filter")?.let { CtxJson.filter(it) } ?: f }

    suspend fun deleteFilter(id: String): Result<Unit> = call(DELETE, listOf(Ctx.SEG_FILTERS, id)).toResult(FILTER_IN_USE) { }

    companion object {
        const val NAME_TAKEN = "这个名字已有令牌在用, 换一个"
        const val FILTER_IN_USE = "还有令牌引用这个过滤器, 先吊销它们或改用别的过滤器"
        private const val BAD_REPLY = "服务端回复不完整"
    }
}

/** 我颁发的令牌, 群里的 @ 候选与 "在读" 提示共用; 设置页改动后刷新。 */
object CtxGrants {
    var mine by mutableStateOf<List<CtxGrant>>(emptyList())
        private set
    private var loaded = false

    fun set(list: List<CtxGrant>) {
        mine = list
        loaded = true
    }

    suspend fun ensure(context: Context) {
        if (loaded) return
        CtxApi(context.applicationContext).grants().onSuccess(::set)
    }
}
