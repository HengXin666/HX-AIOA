// Node 自带 WebSocket (undici) 收到关闭帧后要等对端关 TCP 才发 close; 经诊断通道拿到底层 socket, 好在需要时自己拆掉
import dc from "node:diagnostics_channel";

const CH_CONNECTED = "undici:client:connected";
const CH_WS_OPEN = "undici:websocket:open";
const keyOf = (address, port) => `${address}:${port}`;
// undici 建的连接按本端地址记, 连接关了就删
const sockets = new Map();
let pending = null;
let subscribed = false;

function onConnected({ socket }) {
  const k = keyOf(socket.localAddress, socket.localPort);
  sockets.set(k, socket);
  socket.once("close", () => sockets.get(k) === socket && sockets.delete(k));
}

// open 通道带的是这条 WS 的本端地址, 对上即是它的 socket
function onOpen({ address }) {
  if (!pending || !address) return;
  pending.socket = sockets.get(keyOf(address.address, address.port)) ?? null;
  pending = null;
}

/** 新建 WS 前调用 (一次只开一条); 握手成功后返回对象的 socket 是它的底层连接, 拿不到为 null。 */
export function tapNextWs() {
  if (!subscribed) {
    dc.subscribe(CH_CONNECTED, onConnected);
    dc.subscribe(CH_WS_OPEN, onOpen);
    subscribed = true;
  }
  pending = { socket: null };
  return pending;
}
