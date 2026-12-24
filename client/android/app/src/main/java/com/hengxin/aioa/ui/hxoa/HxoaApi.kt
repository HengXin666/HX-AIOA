package com.hengxin.aioa.ui.hxoa

import com.hengxin.aioa.proto.ApiPaths
import com.hengxin.aioa.ui.clipWrite
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

// hxoa 管理 (内置插件 hengxin666.hxoa, #104) 的解码; 管理页与活动页已由服务端插件界面 hengxin666.hxoa.manage / .activity 经 app.page 渲染, 手写的接口类 HxoaApi 已删 (#1357)。接口见 docs/api/hxoa.md

internal const val HXOA_PATH = ApiPaths.PATH_HXOA

// 数据形状 (HxoaConn HxoaToken HxoaWs HxoaState HxoaDir) 在 app/src/pages 的 HxoaModel.kt (#630)

private fun JSONObject.s(k: String) = optString(k).ifEmpty { null }
private fun <T> JSONArray?.map(f: (JSONObject) -> T): List<T> = if (this == null) emptyList() else (0 until length()).map { f(getJSONObject(it)) }

internal fun parseConns(b: JSONObject): List<HxoaConn> = b.optJSONArray("conns").map { o ->
    val h = o.optJSONObject("hello")
    HxoaConn(o.optString("id"), o.optString("name"), o.optString("base"), h?.s("server"), h?.s("publicUrl"), o.s("error"), o.optString("kind") == "agent")
}

internal fun parseState(b: JSONObject): HxoaState {
    val tun = b.optJSONObject("tunnel")
    val ws = b.optJSONArray("workspaces").map { w ->
        val tokens = w.optJSONArray("tokens").map { t ->
            val wk = t.optJSONObject("worker")
            HxoaToken(t.optString("id"), t.optString("label"), t.optBoolean("online"), t.s("lastSeen"), t.optLong("ops"), wk?.s("branch"), wk?.s("ahead"), wk?.optJSONArray("dirty")?.length() ?: 0, t.s("home"), t.optBoolean("auto"), t.s("lastIp"), wk?.s("behind"))
        }
        HxoaWs(w.optString("id"), w.optString("name"), w.optString("path"), w.optBoolean("workers"), w.optBoolean("exec"), w.optBoolean("git"), w.s("branch"), w.optInt("online"), tokens, w.s("home"), w.optBoolean("homeLib"))
    }
    return HxoaState(b.optString("server"), b.optString("publicUrl"), tun?.let { listOfNotNull(it.s("mode"), it.s("state")).joinToString(" · ") }, ws, tun?.s("error"))
}

internal fun copyText(context: Context, text: String) {
    clipWrite(context, text)
}
