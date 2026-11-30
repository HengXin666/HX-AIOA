package com.hengxin.aioa.ui.mmb

import org.json.JSONArray
import org.json.JSONObject

private const val K_TITLE = "title"
private const val K_URL = "url"
private const val K_STATE = "state"
private const val K_ERR = "err"
private const val K_TARGET = "target"
private const val K_CAT = "cat"
private const val K_MIN = "min"
private const val K_MAX = "max"
private const val K_MUST = "must"
private const val K_NOT = "not"

// pdata 行 body <-> 模型; 字段名与 protocol/src/v1/plugin-mmb.ts 一致
internal object MmbJson {
    private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k).ifEmpty { null }
    private fun JSONObject.num(k: String): Double? = if (has(k) && !isNull(k)) optDouble(k).takeIf { it.isFinite() } else null
    private fun JSONObject.long(k: String): Long? = num(k)?.toLong()
    private fun strings(a: JSONArray?): List<String> = a?.let { (0 until it.length()).mapNotNull { i -> it.optString(i).ifEmpty { null } } }.orEmpty()

    fun offer(o: JSONObject?): MmbOffer? {
        if (o == null) return null
        val p = o.num("p") ?: return null
        return MmbOffer(p, o.optString("mall"), o.str("shop"), o.optString(K_TITLE), o.str(K_URL), o.str("img"))
    }

    fun watch(id: String, b: JSONObject): MmbWatch = MmbWatch(
        id = id,
        title = b.optString(K_TITLE),
        kw = b.optString("kw"),
        cat = b.str(K_CAT),
        min = b.num(K_MIN),
        max = b.num(K_MAX),
        must = strings(b.optJSONArray(K_MUST)),
        not = strings(b.optJSONArray(K_NOT)),
        target = b.num(K_TARGET),
        on = b.optBoolean("on", true),
        created = b.long("created"),
    )

    fun snap(b: JSONObject): MmbSnap {
        val offers = b.optJSONArray("offers")
        val hist = b.optJSONArray("hist")
        return MmbSnap(
            state = b.optString(K_STATE, Mmb.STATE_OK),
            at = b.optLong("at"),
            best = offer(b.optJSONObject("best")),
            offers = offers?.let { a -> (0 until a.length()).mapNotNull { offer(a.optJSONObject(it)) } }.orEmpty(),
            prev = b.num("prev"),
            low = b.num("low"),
            lowAt = b.long("lowAt"),
            hist = hist?.let { a ->
                (0 until a.length()).mapNotNull { i -> a.optJSONArray(i)?.takeIf { it.length() >= 2 }?.let { it.optLong(0) to it.optDouble(1) } }
                    .filter { it.second.isFinite() }
            }.orEmpty(),
            err = b.str(K_ERR),
        )
    }

    fun run(b: JSONObject): MmbRun = MmbRun(
        state = b.optString(K_STATE, Mmb.RUN_IDLE),
        i = b.optInt("i"),
        n = b.optInt("n"),
        cur = b.str("cur"),
        started = b.optLong("started"),
        at = b.optLong("at"),
        next = b.long("next"),
        err = b.str(K_ERR),
    )

    /** 把表单能改的字段写进 body; 空的删掉 (协议里都是可选)。 */
    fun into(body: JSONObject, w: MmbWatch): JSONObject {
        fun opt(k: String, v: Any?) { if (v == null) body.remove(k) else body.put(k, v) }
        body.put(K_TITLE, w.title.trim()).put("kw", w.kw.trim()).put("on", w.on)
        opt(K_CAT, w.cat)
        opt(K_MIN, w.min)
        opt(K_MAX, w.max)
        opt(K_TARGET, w.target)
        opt(K_MUST, w.must.takeIf { it.isNotEmpty() }?.let(::JSONArray))
        opt(K_NOT, w.not.takeIf { it.isNotEmpty() }?.let(::JSONArray))
        w.created?.let { body.put("created", it) }
        return body
    }
}
