import { link, type Frame } from "./link";

/** 推送代替轮询 (#1169): 帧对上就调 load; 长连接断了又连上补调一次 (断线期间的帧收不到, 消息以服务端为准)。返回退订。 */
export function onPush(match: (f: Frame) => boolean, load: () => void): () => void {
  let was = link.state;
  const offFrames = link.frames.on((f) => {
    if (match(f)) load();
  });
  const offStates = link.states.on((s) => {
    if (s === "online" && was !== "online") load();
    was = s;
  });
  return () => (offFrames(), offStates());
}
