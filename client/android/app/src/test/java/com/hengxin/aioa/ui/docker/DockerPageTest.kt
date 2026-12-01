package com.hengxin.aioa.ui.docker

import com.hengxin.aioa.proto.Frames
import com.hengxin.aioa.ui.term.DkContainer
import com.hengxin.aioa.ui.term.TERM_KIND_DK
import com.hengxin.aioa.ui.term.TermDocker
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Docker 页 (#206): kind = "dk" 的会话帧, compose 文件与详情的解析, 按项目分组 (与 Web groupByProject 同规则)。 */
class DockerPageTest {
    private fun ct(id: String, project: String?, service: String?, state: String, workdir: String? = null, files: List<String> = emptyList()) =
        DkContainer(id, id, "img", state, "", 0, emptyList(), emptyList(), project, service, null, workdir, files)

    @Test
    fun 会话帧带kind_普通终端不带() {
        assertEquals(TERM_KIND_DK, JSONObject(Frames.termOpen("s", "nas", "t", 80, 24, TERM_KIND_DK)).getString("kind"))
        assertEquals(false, JSONObject(Frames.termOpen("s", "nas", "t", 80, 24)).has("kind"))
    }

    @Test
    fun 按项目分组_独立容器在最后_组里按服务名() {
        val g = groupByProject(
            listOf(
                ct("b1", null, null, "running"),
                ct("s2", "site", "web", "running", "/srv/site", listOf("/srv/site/compose.yaml")),
                ct("s1", "site", "db", "exited", "/srv/site", listOf("/srv/site/compose.yaml", "/srv/site/override.yml")),
                ct("m1", "monitor", "grafana", "running"),
            ),
        )
        assertEquals(listOf("monitor", "site", ""), g.map { it.project })
        val site = g[1]
        assertEquals(listOf("db", "web"), site.list.map { it.service })
        assertEquals(1, site.running)
        assertEquals("/srv/site", site.workdir)
        assertEquals(listOf("/srv/site/compose.yaml", "/srv/site/override.yml"), site.files)
    }

    @Test
    fun compose文件与详情的回包() = runBlocking {
        lateinit var dk: TermDocker
        val sent = mutableListOf<JSONObject>()
        dk = TermDocker { o ->
            sent += o
            val r = JSONObject().put("t", "dk_res").put("id", o.getString("id"))
            if (o.getString("t") == "dk_compose") {
                r.put("files", JSONArray().put(JSONObject().put("path", "/srv/site/compose.yaml").put("text", "services: {}\n")).put(JSONObject().put("path", "/srv/site/x.yml").put("err", "没有权限读取")))
            } else {
                r.put("inspect", JSONObject().put("env", JSONArray().put("A=1")).put("restart", "always").put("networks", JSONArray().put(JSONObject().put("name", "site_default").put("ip", "172.18.0.2"))))
            }
            dk.onFrame(r)
            true
        }
        val files = dk.compose("site")
        assertEquals("site", sent.last().getString("project"))
        assertEquals("services: {}\n", files[0].text)
        assertNull(files[0].err)
        assertEquals("没有权限读取", files[1].err)
        assertNull(files[1].text)
        val info = dk.inspect("abc")
        assertEquals("abc", sent.last().getString("cid"))
        assertEquals(listOf("A=1"), info.env)
        assertEquals(listOf("site_default" to "172.18.0.2"), info.networks)
        assertEquals("always", info.restart)
        assertNull(info.health)
    }
}
