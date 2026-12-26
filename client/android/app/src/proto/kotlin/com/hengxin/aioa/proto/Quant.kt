package com.hengxin.aioa.proto

import org.json.JSONArray

// 可比数 (#1736, 同协议 quant.ts): 服务端在各自切点里算好结论行随响应下发, 这里只解码与拼成副标题, 不另算口径
data class QuantLine(val key: String, val text: String, val verdict: String)

object Quant {
    const val BAD = "bad"

    fun parse(arr: JSONArray?): List<QuantLine> = (0 until (arr?.length() ?: 0)).mapNotNull { i ->
        arr!!.optJSONObject(i)?.let { QuantLine(it.optString("key"), it.optString("text"), it.optString("verdict")) }
    }

    /** 同协议 quantDescription: 原来的一行后面接结论, 没有结论时照旧。 */
    fun description(head: String, lines: List<QuantLine>): String =
        listOf(head, lines.joinToString("; ") { it.text }).filter { it.isNotEmpty() }.joinToString(" · ")

    fun anyBad(lines: List<QuantLine>): Boolean = lines.any { it.verdict == BAD }
}
