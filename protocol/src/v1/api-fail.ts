// 接口错误 (HTTP 状态 + 错误码 + 给人看的原因): 服务端路由与客户端直连 (#1737) 同用, 协议里的归一函数也抛它
export class ApiFail extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    text: string,
  ) {
    super(text);
  }
}
