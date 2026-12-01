package com.hengxin.aioa.ui.docker

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hengxin.aioa.ui.term.TERM_KIND_DK
import com.hengxin.aioa.ui.term.TermDocker
import com.hengxin.aioa.ui.term.TermHub
import com.hengxin.aioa.ui.term.TermSink
import java.util.UUID

enum class DkPhase { CONNECTING, LIVE, RECONNECTING, CLOSED }

// 会话的尺寸对 Docker 会话没有意义, 只是 term_open 必填
private const val COLS = 80
private const val ROWS = 24

/**
 * Docker 页 (#206) 的一条连接: 一个 kind = "dk" 的会话 (探针不开 pty), 门槛与终端相同 (票据由资源页的密码框换来)。
 * 断线由 [TermHub] 自动接回; 离开页面 [close] 结束会话。与 Web term/dk-hosts.ts 同一套帧。
 */
class DockerConn(private val hub: TermHub, val subject: String) {
    val sid = UUID.randomUUID().toString()
    var phase by mutableStateOf(DkPhase.CONNECTING)
        private set
    var reason by mutableStateOf("")
        private set
    val dk: TermDocker get() = hub.docker(sid)

    private val sink = object : TermSink {
        override fun ready(trunc: Boolean) {
            phase = DkPhase.LIVE
            reason = ""
        }
        override fun data(b64: String) = Unit
        override fun reconnecting(reason: String?) {
            if (phase == DkPhase.CLOSED) return
            phase = DkPhase.RECONNECTING
            this@DockerConn.reason = reason.orEmpty()
        }
        override fun closed(reason: String?) {
            phase = DkPhase.CLOSED
            this@DockerConn.reason = reason ?: "会话已结束"
        }
    }

    fun open(ticket: String) {
        if (!hub.open(sid, subject, ticket, COLS, ROWS, sink, TERM_KIND_DK)) sink.closed("未连接到服务端")
    }

    fun close() = hub.close(sid)
}
