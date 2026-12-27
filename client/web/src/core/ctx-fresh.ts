// 本群在读什么时候重读 (#23111): 变化都由服务端推帧 (ctx_bots, ctx_reach), 只在可能漏帧之后重读一次, 不按时间轮询

/** 漏帧的时刻: 页面在后台满这么久回到前台, 或连接断过又连上。 */
export const BOTS_STALE_MS = 60_000;

/** 读到的一份 (at 是读到或收到推送的时刻) 在 wake 之前就算旧, 下次用到时重读一次; 没读过要读。 */
export const botsStale = (at: number | undefined, wake: number, had: boolean): boolean => !had || (at !== undefined && at < wake);

/** 页面回到前台: 在后台满 BOTS_STALE_MS 才记一次漏帧时刻, 否则不变。 */
export const wakeOnVisible = (hiddenAt: number | undefined, now: number, wake: number): number => (hiddenAt !== undefined && now - hiddenAt >= BOTS_STALE_MS ? now : wake);
