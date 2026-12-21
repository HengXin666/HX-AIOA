package com.hengxin.aioa.proto

import kotlin.test.Test
import kotlin.test.assertEquals

/** 令牌的权限变更记录 (#882, 协议 CtxPermsChange): 新的在后照原样, 缺 by 的条目跳过, 旧服务端没这个字段是空。 */
class CtxPermsLogJsonTest {
    private fun grant(extra: String) = CtxJson.grant(org.json.JSONObject("""{"id":"ctx_1","name":"a","uid":"u1","scope":{"kind":"room","channel":"g1"},"perms":["read"]$extra}"""))!!

    @Test fun 解码变更记录() {
        val g = grant(""","permsLog":[{"by":"u1","at":10,"from":["read","send"],"to":["read"]},{"at":11,"from":[],"to":["read"]},{"by":"u1","at":12,"from":["read"],"to":["read","bogus","listen"]}]""")
        assertEquals(
            listOf(
                CtxPermsChange("u1", 10, listOf(CtxPerm.READ, CtxPerm.SEND), listOf(CtxPerm.READ)),
                CtxPermsChange("u1", 12, listOf(CtxPerm.READ), listOf(CtxPerm.READ, CtxPerm.LISTEN)),
            ),
            g.permsLog,
        )
    }

    @Test fun 旧服务端没有记录() = assertEquals(emptyList<CtxPermsChange>(), grant("").permsLog)
}
