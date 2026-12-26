package com.hengxin.aioa.data

import android.content.Context
import java.io.File

/**
 * 通知用的头像索引 (#151): 界面进程写 "群 / 发送者 -> 头像 id", :link 进程读了再去磁盘头像缓存取图;
 * :link 进程缺图时补问服务端 (#468) 与收换头像帧也写成员这一类, 收到带头像的 Agent 消息写 Agent 这一类 (#1839), 不加载 UI 类。每行 "类别\t键\t值"; 按文件修改时间缓存。
 */
object AvatarIndex {
    private const val FILE = "avatar-index.txt"
    private const val SEP = '\t'
    private const val GROUP = "g"
    private const val SENDER = "s"
    private const val MEMBER = "u"
    // Agent 来源自带的头像 (#1839, 推送信封 source.face): 设的图 id 与二次元种子
    private const val AGENT = "a"
    private const val SEED = "d"
    // 群成员头像在打开某个群时拉到, 没记下的人由 UserFaces 按批问服务端 (#465), 换头像随 chat_sync faces 帧改 (#468); 超过上限丢最早记下的
    private const val MEMBER_MAX = 500
    private val lock = Any()

    @Volatile
    private var cache: Pair<Long, Map<String, String>> = 0L to emptyMap()

    /** 群资料里的头像 (单聊由服务端填对方头像), 整类替换。 */
    fun writeGroups(context: Context, avatars: Map<String, String>) = replace(context, GROUP, avatars)

    /** 主人给系统发送者与 Agent 设的头像, 整类替换。 */
    fun writeSenders(context: Context, avatars: Map<String, String>) = replace(context, SENDER, avatars)

    /** 群成员 (真人, 键为 user:<uid>) 的头像, 合并进去; 值为空串的是去掉了头像。 */
    fun addMembers(context: Context, avatars: Map<String, String>) = synchronized(lock) {
        val all = read(context)
        val kept = all.filterKeys { !it.startsWith(MEMBER + SEP) }
        val members = LinkedHashMap(all.filterKeys { it.startsWith(MEMBER + SEP) })
        avatars.forEach { (k, v) -> members.remove(key(MEMBER, k)); if (v.isNotEmpty()) members[key(MEMBER, k)] = v }
        save(context, all, kept + members.entries.toList().takeLast(MEMBER_MAX).associate { it.key to it.value })
    }

    /** Agent 来源自带的头像, 按来源 id 覆盖; 没变就不写。 */
    fun putAgent(context: Context, sid: String, avatar: String?, seed: String?) {
        val now = lookup(context)
        if (now[key(AGENT, sid)] == avatar && now[key(SEED, sid)] == seed) return
        synchronized(lock) {
            val all = read(context)
            val next = LinkedHashMap(all).apply {
                remove(key(AGENT, sid))
                remove(key(SEED, sid))
                avatar?.let { put(key(AGENT, sid), it) }
                seed?.let { put(key(SEED, sid), it) }
            }
            save(context, all, next)
        }
    }

    fun group(context: Context, key: String): String? = lookup(context)[key(GROUP, key)]

    /** 发送者: Agent 自带的图 (同 App 内 face.avatar 优先), 主人设的图片, 成员资料里的头像。 */
    fun sender(context: Context, sid: String): String? = lookup(context).let { it[key(AGENT, sid)] ?: it[key(SENDER, sid)] ?: it[key(MEMBER, sid)] }

    /** Agent 生成的二次元头像种子。 */
    fun seed(context: Context, sid: String): String? = lookup(context)[key(SEED, sid)]

    private fun replace(context: Context, kind: String, avatars: Map<String, String>) = synchronized(lock) {
        val all = read(context)
        save(context, all, all.filterKeys { !it.startsWith(kind + SEP) } + avatars.entries.associate { key(kind, it.key) to it.value })
    }

    private fun key(kind: String, k: String) = kind + SEP + k.replace(SEP, ' ').replace('\n', ' ')

    private fun save(context: Context, old: Map<String, String>, next: Map<String, String>) {
        if (old == next) return
        val f = File(context.filesDir, FILE)
        // 界面进程与 :link 进程都会写, 临时文件按进程分开, 免得互相写坏
        val tmp = File(f.path + ".tmp" + android.os.Process.myPid())
        tmp.writeText(next.entries.joinToString("\n") { "${it.key}$SEP${it.value}" })
        tmp.renameTo(f)
    }

    private fun lookup(context: Context): Map<String, String> {
        val stamp = File(context.filesDir, FILE).lastModified()
        if (stamp != cache.first) cache = stamp to read(context)
        return cache.second
    }

    private fun read(context: Context): Map<String, String> = runCatching {
        val out = LinkedHashMap<String, String>()
        File(context.filesDir, FILE).takeIf { it.exists() }?.readLines()?.forEach { l ->
            val p = l.split(SEP, limit = 3)
            if (p.size == 3 && p[2].isNotEmpty()) out[p[0] + SEP + p[1]] = p[2]
        }
        out
    }.getOrDefault(emptyMap())
}
