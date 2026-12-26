// 人员池镜像 (#1803): 只在内存的调度状态 (额度记号, 已知额度, 预警档, 桥接发送) 变了时叫一声, 主 DO 稍后重算镜像, 变了才推给读副本
let hook: (() => void) | null = null;
export const onAgentsTouch = (f: (() => void) | null): void => void (hook = f);
export const agentsTouch = (): void => hook?.();
