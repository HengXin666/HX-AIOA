package com.hengxin.aioa.ui.chat

import com.hengxin.hxui.KitTone
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// #833 议题: 解码照 docs/api/topics.md 的形状, 排序照协议 topicOrder, 群流排法照切点 ui.chat.topic.stream 的 core
internal object TopicSamples {
    const val NOW = 1766200000000L
    private const val MIN = 60_000L
    val login = Topic(
        4513, "g_aioa_dev", "登录页白屏", TopicStatus.Open,
        TopicCard("找到登录页白屏的原因并修掉, 刷新不再需要", "原因已定位: Service Worker 缓存了旧 index.html, 新版资源 404。修复由小明的助手进行中", refs = listOf(4512, 4380)),
        listOf(TopicLink("issue", "https://github.com/HengXin666/HX-AIOA/issues/831", "登录页白屏")),
        by = "u_red", at = NOW - 9 * MIN, last = NOW - 2 * MIN, count = 14, collected = listOf(4508, 4509, 4511, 4512),
        people = listOf(TopicPerson("u_red", "小红"), TopicPerson("u_ming", "小明"), TopicPerson("ctx:k1", "小明的助手", true)),
    )
    val release = Topic(4590, "g_aioa_dev", "发版前回归", TopicStatus.Open, TopicCard("发版前把回归跑一遍", "小明: 发版前回归要不要再跑一遍"), last = NOW, count = 2, people = listOf(TopicPerson("u_ming", "小明"), TopicPerson("u_hx", "HX")))
    val build = Topic(4400, "g_aioa_dev", "构建慢了一分钟", TopicStatus.Done, TopicCard("找出构建变慢的原因", conclusion = "依赖缓存键带了时间戳, 改按 lockfile 算, 构建回到 2 分 10 秒。PR #812 已合入。"), closedBy = 4560, last = NOW - 20 * MIN, count = 9, people = listOf(TopicPerson("u_lin", "林"), TopicPerson("ctx:k2", "小红的 Codex", true)))
    val all = listOf(build, login, release)
}

private data class M(val seq: Long, val topic: Long? = null, val card: Topic? = null, val end: Boolean = false)

class TopicModelTest {
    @Test fun 解码议题与参与者() {
        val o = JSONObject(
            """{"id":4513,"room":"g","title":"登录页白屏","status":"open","card":{"goal":"找原因","now":"已定位","refs":[4512]},
            "links":[{"kind":"pr","url":"https://github.com/HengXin666/HX-AIOA/pull/832"}],"by":"u1","at":1,"last":2,"count":14,"collected":[4508,4509],
            "people":[{"id":"u1","name":"小红"},{"id":"ctx:k1","name":"助手","agent":true}],"peopleMore":2}""",
        )
        val t = Topics.parse(o)!!
        assertEquals(TopicStatus.Open, t.status)
        assertEquals("已定位", t.card.now)
        assertNull(t.card.story)
        assertEquals(listOf(4508L, 4509L), t.collected)
        assertEquals("pr #832", t.links.single().label)
        assertTrue(t.people[1].agent)
        assertEquals(4, t.peopleCount)
        assertEquals("小红, 助手 等 4 人", Topics.peopleText(t))
    }

    @Test fun 旧服务端没给参与者时不写人数() {
        val t = Topics.parse(JSONObject("""{"id":7,"title":"x","status":"done","card":{"goal":"g","conclusion":"c","refs":[]},"count":3,"last":0}"""))!!
        assertEquals("3 条", Topics.facts(t, 0))
        assertEquals("c", Topics.line(t))
    }

    @Test fun 列表进行中在前按最近动静() {
        assertEquals(listOf(4590L, 4513L, 4400L), Topics.order(TopicSamples.all).map { it.id })
        assertEquals(listOf(4590L, 4513L), Topics.filter(TopicSamples.all, TopicFilter.Open).map { it.id })
        assertEquals(listOf(4400L), Topics.filter(TopicSamples.all, TopicFilter.Done).map { it.id })
        assertEquals(2, Topics.count(TopicSamples.all, TopicFilter.Open))
        assertEquals("3 人参与 · 14 条 · 2 分钟前", Topics.facts(TopicSamples.login, TopicSamples.NOW))
    }

    @Test fun 群流议题卡放在自己的seq_收进的折叠_议题里的不出现() {
        val v1 = TopicSamples.login.copy(id = 20, collected = listOf(11, 13), card = TopicSamples.login.card.copy(now = "旧"))
        val v2 = v1.copy(card = v1.card.copy(now = "新"))
        val items = listOf(M(10), M(11), M(12), M(13), M(21, topic = 20), M(30, card = v1), M(31), M(40, card = v2), M(41, card = v2, end = true))
        val arrange = { open: Set<Long> -> Topics.arrange(items, { it.seq }, { it.topic != null }, { m -> m.card?.let { it to m.end } }, open) }
        val folded = arrange(emptySet())
        assertEquals(listOf(10L, 12L, 31L, 40L, 41L), folded.map { it.item.seq })
        assertEquals(folded.map { it.item.seq }.sorted(), folded.map { it.item.seq }, "不变量: 群流画出的行严格按 seq")
        assertEquals("新", folded[3].topic?.card?.now)
        assertTrue(folded.last().end)
        val open = arrange(setOf(20L))
        assertEquals(listOf(10L, 12L, 31L, 40L, 11L, 13L, 41L), open.map { it.item.seq })
        assertEquals(20L, open[4].under)
    }

    @Test fun 已结只留一张卡_历史同样_卡不在本地时结论照常() {
        val done = TopicSamples.build.copy(id = 20, collected = emptyList())
        val arrange = { items: List<M> -> Topics.arrange(items, { it.seq }, { it.topic != null }, { m -> m.card?.let { it to m.end } }, emptySet()) }
        val one = arrange(listOf(M(10), M(50, card = done, end = true), M(51, card = done)))
        assertEquals(listOf(10L, 51L), one.map { it.item.seq })
        assertFalse(one.last().end)
        assertEquals(listOf(10L, 50L), arrange(listOf(M(10), M(50, card = done, end = true))).map { it.item.seq })
        val reopened = done.copy(status = TopicStatus.Open)
        assertEquals(listOf(50L, 51L), arrange(listOf(M(50, card = done, end = true), M(51, card = reopened))).map { it.item.seq })
    }

    @Test fun 结论卡认去重键() {
        assertTrue(Topics.isEnd("topic:4513:end", 4513))
        assertFalse(Topics.isEnd("topic:4513", 4513))
    }

    @Test fun 开成议题的标题与关联() {
        assertEquals("查一下为什么白屏, 给个修复 PR", Topics.titleFrom("@小明的助手 查一下为什么白屏, 给个修复 PR\n第二行", listOf("小明", "小明的助手")))
        assertEquals("issue", Topics.linkOf("https://github.com/a/b/issues/831")?.kind)
        assertEquals("pr", Topics.linkOf(" https://github.com/a/b/pull/832 ")?.kind)
        assertEquals("url", Topics.linkOf("https://example.com/req/9")?.kind)
        assertNull(Topics.linkOf("不是链接"))
        val body = Topics.createBody("登录页白屏", listOf(TopicLink("issue", "https://x/issues/1")), 4508, listOf(4508, 4509))
        assertEquals(4508L, body.getLong("anchor"))
        assertEquals(2, body.getJSONArray("seqs").length())
        assertFalse(Topics.createBody("t", emptyList()).has("anchor"))
    }

    @Test fun 改卡记录写成字() {
        val e = Topics.edit(JSONObject("""{"id":3,"topic":1,"by":"ctx:k1","name":"小明的助手","at":5,"field":"refs","before":[1],"after":[1,2]}"""))!!
        assertEquals("#1", e.before)
        assertEquals("#1 #2", e.after)
        assertEquals("(空)", Topics.valueText(TopicField.Now, null))
        assertEquals("已结", Topics.valueText(TopicField.Status, "done"))
        assertEquals("5 条已收进议题, 展开", Topics.foldText(5, false))
    }

    // #2423 结构化字段: 解码与证据链照协议 topicChain (server/test/topic-track-2423.test.ts 同一组例子)
    @Test fun 结构化字段与证据链() {
        val now = 1_800_000_000_000L
        val o = JSONObject("""{"id":9,"room":"g","title":"导出账单","status":"open","card":{"goal":"x","now":"【待评审】"},"state":"doing",
            "owner":{"id":"ctx:a","name":"甲","lease":${now - 12 * 60_000}},
            "acceptance":[{"id":"a","text":"验收a","passes":"yes"},{"id":"b","text":"验收b","passes":"unknown"},{"id":"c","text":"验收c","passes":"no"}]}""")
        val t = Topics.parse(o)!!
        assertEquals(TopicStage.Doing, t.track.state, "\"现在\" 写【待评审】不影响 state")
        assertEquals(
            listOf("原话" to "没挂原话", "验收" to "验收 1/3 通过", "负责人" to "负责人租约已过期 12 分钟", "交付" to "无 PR", "实测" to "未实测"),
            TopicTrack.chain(t.track, now).map { it.label to it.text },
        )
        assertTrue(TopicTrack.chain(t.track, now).none { it.ok })
        val full = TopicTrackData(
            owner = TopicOwner("ctx:a", "甲", 0), acceptance = listOf(TopicAccept("a", "x", "yes")), source = listOf(TopicSource("g", 3, "做个导出", "u")),
            delivery = listOf(TopicDelivery("pr", "#7", "merged", 1), TopicDelivery("test", "线上", "passed", 2)),
        )
        assertTrue(TopicTrack.chain(full, now).all { it.ok })
        assertEquals("PR 1", TopicTrack.chain(full, now)[3].text)
        assertEquals("等主人", Topics.valueText(TopicField.State, "wait_owner"))
        assertNull(Topics.parse(JSONObject("""{"id":1,"status":"open","card":{"goal":"x"}}"""))!!.track.state, "老议题没有 state")
    }

    // #2548 评审通过标验收: 来源一句与线程标过的验收照协议 acceptanceSource / threadAccepts (server/test/thread-accept-via-2548.test.ts 同一组例子)
    @Test fun 验收来源与线程标过的验收() {
        val o = JSONObject("""{"id":9,"room":"g","title":"t","status":"open","card":{"goal":"x"},
            "acceptance":[{"id":"a1","text":"给出根因","passes":"yes","by":"ctx:b","at":9,"via":{"thread":"t7","seq":4,"name":"Hark"}},
            {"id":"a3","text":"两端截图","passes":"yes","by":"user:owner","at":5},{"id":"a4","text":"单测","passes":"unknown","via":{"thread":"t7","seq":0}}]}""")
        val acc = Topics.parse(o)!!.track.acceptance
        assertEquals(TopicAcceptVia("t7", 4, "Hark"), acc[0].via)
        assertEquals(9L, acc[0].at)
        assertEquals("验证: Hark · 来自协作 t7 接受 #4", TopicTrack.acceptSource(acc[0]))
        assertEquals("验证: user:owner", TopicTrack.acceptSource(acc[1]))
        assertNull(acc[2].via, "seq 不是正整数的 via 不认")
        assertEquals(listOf("a1"), TopicThreads.accepts(acc, "t7").map { it.id })
    }

    // #2543 子项与关卡: 解码与显示行照协议 topicTreeView (server/test/topic-tree-rows.test.ts 同一组例子)
    @Test fun 子项与关卡() {
        val o = JSONObject("""{"id":9,"room":"g","title":"导出账单","status":"open","card":{"goal":"x"},
            "children":[{"id":"a","title":"协议加字段","state":"done","who":"甲"},{"id":"b","title":"服务端接线","state":"doing","who":"乙","issue":2495,"after":["a"]},
              {"id":"c","title":"两端界面","state":"open","after":["a","b"]},{"id":"d","title":"截图","state":"needs_verify","who":"丙"},{"id":"e","title":"文档","state":"hold"}],
            "gate":{"kind":"review","state":"approved","by":"HX","at":5}}""")
        val v = TopicTree.view(Topics.parse(o)!!.tree)
        assertEquals("子项 1/5 完成", v.summary)
        assertEquals(
            listOf(
                listOf("b", "进行中", "乙 · issue #2495"), listOf("d", "待验收", "丙"), listOf("e", "挂起", ""),
                listOf("c", "待进行", "等 服务端接线"), listOf("a", "已完成", "甲"),
            ),
            v.rows.map { listOf(it.id, it.state, it.sub) },
        )
        assertEquals(listOf(KitTone.Primary, KitTone.Default, KitTone.Warning, KitTone.Muted, KitTone.Success), v.rows.map { it.tone })
        assertEquals(TopicGateView("已点头", KitTone.Success, "HX", 5), v.gate)
        val none = TopicTree.view(Topics.parse(JSONObject("""{"id":1,"status":"open","card":{"goal":"x"}}"""))!!.tree)
        assertTrue(none.rows.isEmpty() && none.gate == null && none.summary.isEmpty(), "没子项没关卡两行都不出")
    }
}
