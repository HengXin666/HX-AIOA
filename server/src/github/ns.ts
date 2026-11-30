// GitHub 数据按账号分开 (#200): 主人沿用原来的表名与 KV 键 (#200 前的数据原地归主人, 不搬不写),
// 其余账号在表名与 KV 键后面加账号后缀; 只有启用了且绑了令牌的账号才会建表, 空闲账号零读写

/** 账号后缀: 主人为空, 其余为 "_" 加规范化的账号 id (只含小写字母, 数字, 下划线, 能直接拼进表名)。 */
export function acctSuffix(uid: string, owner: string): string {
  return uid === owner ? "" : `_${uid.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`;
}

/** GitHub 插件用到的 KV 读写 (DurableObjectStorage 的子集)。 */
export type Kv = {
  get<T>(key: string): Promise<T | undefined>;
  get<T>(keys: string[]): Promise<Map<string, T>>;
  put<T>(key: string, value: T): Promise<void>;
  put<T>(entries: Record<string, T>): Promise<void>;
  delete(key: string): Promise<boolean>;
  delete(keys: string[]): Promise<number>;
};

/** 给每个键加账号后缀的 KV; 后缀为空时直接用原存储。 */
class NsKv implements Kv {
  constructor(
    private readonly s: Kv,
    private readonly sfx: string,
  ) {}

  private k = (key: string) => key + this.sfx;

  get<T>(key: string): Promise<T | undefined>;
  get<T>(keys: string[]): Promise<Map<string, T>>;
  async get<T>(key: string | string[]): Promise<T | undefined | Map<string, T>> {
    if (typeof key === "string") return this.s.get<T>(this.k(key));
    const got = await this.s.get<T>(key.map(this.k));
    const out = new Map<string, T>();
    for (const x of key) {
      const v = got.get(this.k(x));
      if (v !== undefined) out.set(x, v);
    }
    return out;
  }

  put<T>(key: string, value: T): Promise<void>;
  put<T>(entries: Record<string, T>): Promise<void>;
  put<T>(key: string | Record<string, T>, value?: T): Promise<void> {
    if (typeof key === "string") return this.s.put(this.k(key), value as T);
    return this.s.put(Object.fromEntries(Object.entries(key).map(([x, v]) => [this.k(x), v])));
  }

  delete(key: string): Promise<boolean>;
  delete(keys: string[]): Promise<number>;
  delete(key: string | string[]): Promise<boolean | number> {
    return typeof key === "string" ? this.s.delete(this.k(key)) : this.s.delete(key.map(this.k));
  }
}

export const nsKv = (storage: Kv, sfx: string): Kv => (sfx ? new NsKv(storage, sfx) : storage);
