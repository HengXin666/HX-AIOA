import { fetcher } from "../plugins/sdk/fetcher";

// 单测直接 new HxoaService 时的出网口; 插件宿主建服务时传入按清单约束的 ctx.fetch
export const hxoaNet = fetcher();
