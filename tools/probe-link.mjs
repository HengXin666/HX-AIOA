// 连接看门狗: 握手超时或连续几次 ping 没有 pong 就判死 (半开连接不会触发 close), 交给调用方断开重连
export function watchLink({ connectMs, pingMs, maxMissed, ping, dead, timers = { setTimeout, clearTimeout, setInterval, clearInterval } }) {
  let missed = 0;
  let tick;
  let over = false;
  const stop = () => {
    over = true;
    timers.clearTimeout(boot);
    timers.clearInterval(tick);
  };
  // close 与 error 也经这里, 同一条连接 dead 只调一次
  const fail = (why) => {
    if (over) return;
    stop();
    dead(why);
  };
  const boot = timers.setTimeout(() => fail(`连接超时 ${connectMs / 1000}s`), connectMs);
  return {
    opened() {
      if (over) return;
      timers.clearTimeout(boot);
      missed = 1;
      ping();
      tick = timers.setInterval(() => {
        if (missed >= maxMissed) return fail(`连续 ${maxMissed} 次 ping 没有 pong`);
        missed++;
        ping();
      }, pingMs);
    },
    pong() {
      missed = 0;
    },
    fail,
    stop,
  };
}

// 摘掉回调再关, 旧连接迟到的事件不会再触发重连
export function dropSocket(ws) {
  ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  try {
    ws.close();
  } catch {}
}
