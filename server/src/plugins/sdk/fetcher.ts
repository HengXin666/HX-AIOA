/** 模块级出网口: 插件的底层函数都经它出网, create() 时换成按清单约束的 fetch; 单测里不换就是原生 fetch。 */
export function fetcher(): { fetch: typeof fetch; use: (f: typeof fetch) => void } {
  let f: typeof fetch = (input, init) => fetch(input, init);
  return { fetch: (input, init) => f(input, init), use: (next) => void (f = next) };
}
