package com.hengxin.aioa.proto

import org.json.JSONObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** projects 帧解码与合帧 (#259 D1): 整份, 增量整条替换, 删除, 星标。 */
class ProjectsTest {
    private val dm = """{"id":"j:dm","workspace":"","name":"私聊","access":"invite","status":"active","createdBy":"","created":0,"ord":0,"builtin":"dm","role":"member","manage":false,"domains":[],"chats":[]}"""
    private val d1 = """{"id":"d1","name":"域","ord":0}"""
    private val chats = """{"channel":"1001","domain":"d1","ord":0},{"channel":"1002","ord":1}"""
    private fun proj(id: String, role: String = "", domains: String = d1, places: String = chats) =
        """{"id":"$id","workspace":"w:t","name":"$id","access":"public","status":"active","createdBy":"u_me","created":1,"ord":1,"manage":true$role,"domains":[$domains],"chats":[$places]}"""
    private val admin = ""","role":"admin""""
    private val full = """{"t":"projects","full":{"workspaces":[{"id":"w:novice","name":"新手村","builtin":true,"ord":0,"member":true,"manage":false,"create":"no"},{"id":"w:t","name":"团队","builtin":false,"ord":1,"member":true,"manage":true,"create":"direct","createProject":"approval"}],"projects":[$dm,${proj("j:p", admin)}],"stars":[{"k":"project","id":"j:p"},{"k":"bad","id":"x"}]}}"""

    @Test
    fun 项目图标_有就解出_没有或null为空() {
        val v = start().apply(decode("""{"t":"projects","upsert":{"projects":[${proj("j:p").dropLast(1)},"icon":"img:abc"}]}}"""))
        assertEquals("img:abc", v.project("j:p")?.icon)
        assertEquals(null, start().project("j:p")?.icon)
        val cleared = v.apply(decode("""{"t":"projects","upsert":{"projects":[${proj("j:p").dropLast(1)},"icon":null}]}}"""))
        assertEquals(null, cleared.project("j:p")?.icon)
    }

    private fun decode(raw: String) = ProjectsDecode.frame(JSONObject(raw))
    private fun start() = ProjectsView.EMPTY.apply(decode(full))

    @Test
    fun 整份解码() {
        val v = start()
        assertEquals(listOf(NOVICE_WORKSPACE_ID, "w:t"), v.workspaces.map { it.id })
        assertEquals(CreateOption.NO, v.workspaces[0].create)
        assertNull(v.workspaces[0].createProject)
        assertEquals(CreateProjectMode.APPROVAL, v.workspaces[1].createProject)
        val p = v.project("j:p")!!
        assertEquals(ProjectRole.ADMIN, p.role)
        assertEquals(ProjectAccess.PUBLIC, p.access)
        assertNull(p.domains.single().notify)
        assertEquals(listOf(StarRef(StarKind.PROJECT, "j:p")), v.stars)
        assertEquals(DM_PROJECT_ID, v.projectOfChat("dm:u_a:u_me"))
        assertEquals("j:p", v.projectOfChat("1002"))
        assertEquals("d1", v.domainOf("1001"))
        assertEquals(null, v.projectOfChat("9"))
    }

    @Test
    fun 增量按id整条替换_不做字段合并() {
        val up = """{"t":"projects","upsert":{"projects":[${proj("j:p", domains = """{"id":"d1","name":"改名","ord":0,"notify":"mute"}""")}]}}"""
        val v = start().apply(decode(up))
        val p = v.project("j:p")!!
        assertNull(p.role)
        assertEquals(NotifyMode.MUTE, p.domains.single().notify)
        assertEquals("改名", p.domains.single().name)
        assertEquals(listOf(DM_PROJECT_ID, "j:p"), v.projects.map { it.id })
        val added = v.apply(decode("""{"t":"projects","upsert":{"projects":[${proj("j:q")}],"workspaces":[{"id":"w:n","name":"新","builtin":false,"ord":2,"member":false,"manage":false,"create":"no"}]}}"""))
        assertEquals(listOf(DM_PROJECT_ID, "j:p", "j:q"), added.projects.map { it.id })
        assertEquals("w:n", added.workspaces.last().id)
    }

    @Test
    fun 删除与星标整份替换() {
        val v = start().apply(decode("""{"t":"projects","remove":{"projects":["j:p"],"workspaces":["w:t"]},"stars":[{"k":"chat","id":"1001"},{"k":"domain","id":"d1"}]}"""))
        assertEquals(listOf(DM_PROJECT_ID), v.projects.map { it.id })
        assertEquals(listOf(NOVICE_WORKSPACE_ID), v.workspaces.map { it.id })
        assertEquals(listOf(StarRef(StarKind.CHAT, "1001"), StarRef(StarKind.DOMAIN, "d1")), v.stars)
        val keep = start().apply(decode("""{"t":"projects","upsert":{"projects":[]}}"""))
        assertEquals(start().stars, keep.stars)
    }

    @Test
    fun 删群后服务端重发项目_群从状态里消失() {
        val before = start()
        assertEquals("j:p", before.projectOfChat("1002"))
        val gone = proj("j:p", admin, places = """{"channel":"1001","domain":"d1","ord":0}""")
        val v = before.apply(decode("""{"t":"projects","upsert":{"projects":[$gone]}}"""))
        assertNull(v.projectOfChat("1002"))
        assertEquals(listOf("1001"), v.project("j:p")!!.chats.map { it.channel })
    }

    @Test
    fun 形状不对的条目丢掉() {
        val v = ProjectsDecode.view(JSONObject("""{"workspaces":[{"id":"w:x","create":"maybe"}],"projects":[{"id":"j:x","access":"secret","status":"active"},${proj("j:ok")}],"stars":"x"}"""))
        assertTrue(v.workspaces.isEmpty())
        assertEquals(listOf("j:ok"), v.projects.map { it.id })
        assertTrue(v.stars.isEmpty())
    }

    @Test
    fun 星标请求体() {
        val body = ProjectsDecode.starsBody(listOf(StarRef(StarKind.DOMAIN, "d1")))
        assertEquals("""{"stars":[{"k":"domain","id":"d1"}]}""", body.toString())
    }
}
