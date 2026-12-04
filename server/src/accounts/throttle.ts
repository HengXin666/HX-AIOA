import { LOGIN_FAIL_IP_LIMIT, LOGIN_FAIL_LIMIT, LOGIN_FAIL_NAME_LIMIT, LOGIN_FAIL_WINDOW_MS, LOGIN_THROTTLE_MAX } from "./constants";

type Win = { since: number; count: number };
type Key = { key: string; limit: number };

// 登录失败计数 (#321): 用户名 + IP 低阈值, 用户名全局与单个 IP 高阈值; 陌生人只能锁住自己那一对, 锁不住主人。内存计数, 休眠后清零可以接受
export class LoginThrottle {
  private readonly wins = new Map<string, Win>();

  private keys(name: string, ip: string): Key[] {
    return [
      { key: `p:${name}\n${ip}`, limit: LOGIN_FAIL_LIMIT },
      { key: `n:${name}`, limit: LOGIN_FAIL_NAME_LIMIT },
      { key: `i:${ip}`, limit: LOGIN_FAIL_IP_LIMIT },
    ];
  }

  private over({ key, limit }: Key, now: number): boolean {
    const w = this.wins.get(key);
    return !!w && now - w.since < LOGIN_FAIL_WINDOW_MS && w.count >= limit;
  }

  /** 拦不拦: pair (用户名 + IP 或单个 IP 超限, 谁都拦), name (只是用户名全局超限, 信任 IP 可放行), 或 null。 */
  blocked(name: string, ip: string, now: number): "pair" | "name" | null {
    const [pair, all, byIp] = this.keys(name, ip);
    if (this.over(pair!, now) || this.over(byIp!, now)) return "pair";
    return this.over(all!, now) ? "name" : null;
  }

  fail(name: string, ip: string, now: number): void {
    if (this.wins.size > LOGIN_THROTTLE_MAX) for (const [k, w] of this.wins) if (now - w.since >= LOGIN_FAIL_WINDOW_MS) this.wins.delete(k);
    for (const { key } of this.keys(name, ip)) {
      const w = this.wins.get(key);
      if (!w || now - w.since >= LOGIN_FAIL_WINDOW_MS) this.wins.set(key, { since: now, count: 1 });
      else w.count += 1;
    }
  }

  // 登录成功只清这一对与用户名全局计数; IP 计数不清, 免得拿自己的号登录一次就重置喷洒计数
  clear(name: string, ip: string): void {
    const [pair, all] = this.keys(name, ip);
    this.wins.delete(pair!.key);
    this.wins.delete(all!.key);
  }
}
