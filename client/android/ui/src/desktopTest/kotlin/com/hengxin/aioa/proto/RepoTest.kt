package com.hengxin.aioa.proto

import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** 群的生效仓库 (#845): 与协议 repo.ts 同算法, 用例同 server/test/repo-protocol.test.ts, 文字逐字核对协议。 */
class RepoTest {
    private fun root(): File = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "protocol/src/index.ts").exists() }
    private fun protocol(): String = File(root(), "protocol/src/v1/repo.ts").readText()
    private fun word(src: String, key: String): String = Regex("""\b$key: "([^"]*)"""").find(src.substringAfter("REPO_TEXT"))!!.groupValues[1]

    @Test
    fun 远端归一() {
        val want = "https://github.com/HengXin666/HX-AIOA"
        listOf("git@github.com:HengXin666/HX-AIOA.git", "https://github.com/HengXin666/HX-AIOA", "https://github.com/HengXin666/HX-AIOA.git/", "ssh://git@github.com:22/HengXin666/HX-AIOA.git", "github.com/HengXin666/HX-AIOA", "https://www.github.com/HengXin666/HX-AIOA?tab=x")
            .forEach { assertEquals(want, Repo.githubUrl(it), it) }
        listOf("", "git@gitlab.com:a/b.git", "https://github.com/onlyowner", "https://github.com/a/b/c", "C:\\repo", "https://evil.com/github.com/a/b", "github.com/../x")
            .forEach { assertNull(Repo.githubUrl(it), it) }
    }

    @Test
    fun 生效值与来源() {
        val inherit = RepoRef("https://github.com/a/b", RepoSource.HXOA, "b", MappingLevel.PROJECT)
        assertEquals(RepoRef("https://github.com/x/y", RepoSource.GROUP), Repo.chat("https://github.com/x/y", inherit))
        assertEquals(inherit, Repo.chat(null, inherit))
        assertEquals(inherit, Repo.chat("", inherit))
        assertNull(Repo.chat(null, null))
        assertEquals("来自 hxoa 工作区 b (项目)", Repo.sourceLine(inherit))
        assertEquals("本群设置", Repo.sourceLine(RepoRef("u", RepoSource.GROUP)))
        assertEquals("a/b", Repo.label("https://github.com/a/b"))
        assertEquals("gitea.me/a/b", Repo.label("https://gitea.me/a/b/"))
        assertEquals("来自 hxoa 工作区 b (项目), 填了就用这里的, 清空回到继承的仓库", Repo.hint(null, inherit))
        assertEquals("已覆盖继承的 a/b (来自 hxoa 工作区 b (项目)), 清空回到它", Repo.hint("https://github.com/x/y", inherit))
        assertEquals(Repo.EMPTY_HINT, Repo.hint("https://github.com/x/y", null))
    }

    @Test
    fun 解帧() {
        val r = Repo.parse(JSONObject("""{"url":"https://github.com/a/b","from":"hxoa","ws":"b","level":"domain"}"""))
        assertEquals(RepoRef("https://github.com/a/b", RepoSource.HXOA, "b", MappingLevel.DOMAIN), r)
        assertEquals(RepoRef("u", RepoSource.GROUP), Repo.parse(JSONObject("""{"url":"u","from":"group"}""")))
        assertNull(Repo.parse(JSONObject("""{"url":"u","from":"x"}""")))
        assertNull(Repo.parse(JSONObject("""{"from":"hxoa"}""")))
        assertNull(Repo.parse(null))
    }

    @Test
    fun 文字同协议() {
        val src = protocol()
        assertEquals(word(src, "title"), Repo.TITLE)
        assertEquals(word(src, "group"), Repo.GROUP)
        assertEquals(word(src, "overrideHint"), Repo.OVERRIDE_HINT)
        assertEquals(listOf("group", "hxoa"), Regex(""""(\w+)"""").findAll(src.lines().first { it.contains("REPO_SOURCES =") }).map { it.groupValues[1] }.toList())
        assertEquals(RepoSource.entries.map { it.wire }, listOf("group", "hxoa"))
    }
}
