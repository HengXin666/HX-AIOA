// nodejs_als (#1540): workerd 只开 node:async_hooks 的 AsyncLocalStorage, 这里只声明用到的部分
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined;
    run<R>(store: T, fn: () => R): R;
  }
}
