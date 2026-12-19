import { cloudMediaIsImage, TURN_RECORD_LIMIT, TURN_RECORD_NONE, type CloudMedia, type FileRef, type MsgCardPart, type TurnRecord, type TurnRecordItem } from "@hx-aioa/protocol";

// 切点 ui.chat.turn.record (#712): 回合卡的执行记录只看这张卡的这一回合 (服务端标 mine 的条目: 转发的那条起到下一条用户消息前, 加这一回合里读别的群);
// 记录里的图与文件先认卡上已存成群文件的同一个 (群成员都能看, 地址已取过), 认不出才用网关给的地址 (代理地址只有接入人取得到)
export type RecordMedia = { key: string; image: boolean; name: string; file?: FileRef; url?: string; mime?: string; size?: number };
export type RecordRow = Omit<TurnRecordItem, "media"> & { media: RecordMedia[] };
export type RecordView = { rows: RecordRow[]; others: number; empty?: string };

export const RECORD_OUT_OF_RANGE = `这一回合不在它最近 ${TURN_RECORD_LIMIT} 条对话里, 看不到了`;
const NAME_IMAGE = "图片";
const NAME_FILE = "文件";

type CardMedia = Extract<MsgCardPart, { type: "media" }>["media"][number];

const cardMedia = (parts: readonly MsgCardPart[]): CardMedia[] => parts.flatMap((p) => (p.type === "media" ? p.media.filter((m) => m.file) : []));

/** 卡上同一个附件: 网关地址一样, 或名字一样 (存成群文件后地址换了, 名字还在)。 */
function sameOnCard(x: CloudMedia, card: CardMedia[]): FileRef | undefined {
  const hit = card.find((m) => (x.url && m.url === x.url) || (x.name && (m.name === x.name || m.file?.name === x.name)));
  return hit?.file;
}

function recordMedia(x: CloudMedia, card: CardMedia[], key: string): RecordMedia {
  const file = sameOnCard(x, card);
  const image = cloudMediaIsImage(x.kind, x.mime ?? file?.mime ?? "", [x.name ?? "", file?.name ?? ""]);
  const name = x.name || file?.name || (image ? NAME_IMAGE : NAME_FILE);
  return { key, image, name, ...(file ? { file } : x.url ? { url: x.url } : {}), ...(x.mime ? { mime: x.mime } : {}), ...(x.size !== undefined ? { size: x.size } : {}) };
}

/** ui.chat.turn.record 的 core: 实现。只留这一回合的条目, 附件对上卡上的群文件; others 是同一对话里别的回合的条数, empty 是没有条目时的说明。 */
export function turnRecordView(rec: TurnRecord, parts: readonly MsgCardPart[]): RecordView {
  const card = cardMedia(parts);
  const rows = rec.items.filter((it) => it.mine).map((it): RecordRow => ({ ...it, media: (it.media ?? []).map((x, i) => recordMedia(x, card, `${it.id}:${i}`)) }));
  const others = rec.items.length - rows.length;
  if (rows.length) return { rows, others };
  return { rows, others, empty: rec.items.length ? RECORD_OUT_OF_RANGE : (rec.note ?? TURN_RECORD_NONE) };
}

/** 整个记录里的图按出现顺序排成一列 (看大图时左右翻整回合), 每条记录的图在这一列里从第几张起。 */
export function recordImages(rows: readonly RecordRow[]): { images: RecordMedia[]; from: Record<string, number> } {
  const images: RecordMedia[] = [];
  const from: Record<string, number> = {};
  for (const r of rows) {
    from[r.id] = images.length;
    images.push(...r.media.filter((m) => m.image));
  }
  return { images, from };
}
