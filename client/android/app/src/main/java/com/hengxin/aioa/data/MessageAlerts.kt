package com.hengxin.aioa.data

import android.database.sqlite.SQLiteDatabase
import com.hengxin.aioa.data.MessageDb.Companion.CTX_SID
import com.hengxin.aioa.data.MessageDb.Companion.C_BY
import com.hengxin.aioa.data.MessageDb.Companion.C_EXTRA
import com.hengxin.aioa.data.MessageDb.Companion.C_GRP
import com.hengxin.aioa.data.MessageDb.Companion.C_MINE
import com.hengxin.aioa.data.MessageDb.Companion.C_PRIO
import com.hengxin.aioa.data.MessageDb.Companion.C_REMIND
import com.hengxin.aioa.data.MessageDb.Companion.C_SEEN
import com.hengxin.aioa.data.MessageDb.Companion.C_SEQ
import com.hengxin.aioa.data.MessageDb.Companion.C_SID
import com.hengxin.aioa.data.MessageDb.Companion.C_STYPE
import com.hengxin.aioa.data.MessageDb.Companion.STREAM
import com.hengxin.aioa.data.MessageDb.Companion.T_MSG
import com.hengxin.aioa.data.MessageDb.Companion.USER_SID
import com.hengxin.aioa.data.MessageDb.Companion.X_MENTIONS
import com.hengxin.aioa.data.MessageDb.Companion.X_TYPE
import com.hengxin.aioa.proto.AlertMsg
import com.hengxin.aioa.proto.ChatRules
import com.hengxin.aioa.proto.NotifyRules
import com.hengxin.aioa.proto.UnreadBase
import com.hengxin.aioa.proto.UnreadBases
import org.json.JSONObject

// 本机库里提醒与未读基线的查询 (照协议 alertOf 与服务端未读基线), 与 v7 的列

/**
 * v7 (#528): 提醒判定照协议 alertOf, 来源类型, 发送人, 优先级, 定时提醒各存一列
 * 旧行回填能确定的: user:<uid> 来源是人 (by 取 uid), ctx: 是外接机器人, 附加列里存过的来源类型 (非人的) 照搬;
 * 其余没存类型的留空, 判定时同 Web 没有 source.type 的消息走 pushNotifies
 */
internal fun upgradeTo7(db: SQLiteDatabase) {
    for (col in listOf("$C_STYPE TEXT", "$C_BY TEXT", "$C_PRIO TEXT", "$C_REMIND INTEGER NOT NULL DEFAULT 0")) db.execSQL("ALTER TABLE $T_MSG ADD COLUMN $col")
    db.execSQL("UPDATE $T_MSG SET $C_STYPE = '${ChatRules.SOURCE_USER}', $C_BY = substr($C_SID, ${USER_SID.length + 1}) WHERE $C_SID LIKE '$USER_SID%'")
    db.execSQL("UPDATE $T_MSG SET $C_STYPE = '${ChatRules.SOURCE_CTX}' WHERE $C_STYPE IS NULL AND $C_SID LIKE '$CTX_SID%'")
    db.execSQL("UPDATE $T_MSG SET $C_STYPE = '${ChatRules.SOURCE_USER}' WHERE $C_STYPE IS NULL AND $C_MINE = 1")
    val typed = db.rawQuery("SELECT $C_SEQ, $C_EXTRA FROM $T_MSG WHERE $C_STYPE IS NULL AND $C_EXTRA LIKE '%\"$X_TYPE\":%'", null).use { c ->
        buildList<Pair<Long, String>> { while (c.moveToNext()) runCatching { JSONObject(c.getString(1)).optString(X_TYPE) }.getOrNull()?.takeIf { it.isNotEmpty() }?.let { add(c.getLong(0) to it) } }
    }
    typed.forEach { (seq, type) -> db.execSQL("UPDATE $T_MSG SET $C_STYPE = ? WHERE $C_SEQ = ?", arrayOf<Any>(type, seq)) }
}

/** 未读区间里有没有 @我 或 @所有人 (#139, 被 @ 之后又来消息也还提示), 几条按提醒设置会提醒 (#259, 照协议 alertOf #528) */
internal fun MessageDb.alertsSince(key: String, uid: String?, rules: NotifyRules): Pair<Boolean, Int> =
    readableDatabase.rawQuery(
        "SELECT $C_SID, $C_EXTRA, $C_STYPE, $C_BY, $C_PRIO, $C_REMIND FROM $T_MSG WHERE $C_GRP = ? AND $C_SEQ > ? AND $C_MINE = 0 AND $C_SEEN = 0 AND $STREAM",
        arrayOf(key, groupRead(key).toString()),
    ).use { c ->
        var at = false
        var n = 0
        while (c.moveToNext()) {
            val a = c.getString(1)?.let { runCatching { JSONObject(it).optJSONArray(X_MENTIONS) }.getOrNull() }
            val m = (0 until (a?.length() ?: 0)).map { a!!.optString(it) }
            if (ChatRules.mentionsUser(m, uid)) at = true
            val remind = c.getInt(5) != 0
            val alert = AlertMsg(if (remind) ChatRules.KIND_EVENT else "", c.getString(0).orEmpty(), c.getString(2), c.getString(4), c.getString(3), m, remind)
            if (rules.alerts(key, alert)) n++
        }
        at to n
    }

/** 服务端未读基线 (#529) 之后本机收到的未读条数: seq 大于 head 与已读位置的较大者 */
internal fun MessageDb.unreadAfterHead(key: String, b: UnreadBase): Int = longQuery(
    "SELECT COUNT(*) FROM $T_MSG WHERE $C_GRP = ? AND $C_SEQ > ? AND $C_MINE = 0 AND $C_SEEN = 0 AND $STREAM",
    arrayOf(key, UnreadBases.from(b).toString()),
).toInt()
