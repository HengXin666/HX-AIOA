import type { ReactNode, SVGProps } from "react";

// 看板标题图标 (#167): 自己画的一套, 16 格网格, 1.5 线宽, 圆头; 只用 currentColor, 每个图标最多一处实心作视觉重心, 不上彩色不垫底
type P = SVGProps<SVGSVGElement>;
const glyph = (body: ReactNode) =>
  function Glyph(p: P) {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        {...p}
      >
        {body}
      </svg>
    );
  };
const DOT = { fill: "currentColor", stroke: "none" } as const;

/** 活跃: 一条基线上起一个波峰, 峰顶一个点 */
export const GPulse = glyph(
  <>
    <path d="M1.5 10h3l1.5-3 2 5.5L10 4l1.5 6h3" />
    <circle cx="10" cy="3.2" r="1.3" {...DOT} />
  </>,
);

/** 消息来源: 三条线汇进一个托盘 */
export const GInbox = glyph(
  <>
    <path d="M2 9.5h3l1 1.8h4l1-1.8h3V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
    <path d="M4.5 2.5 6.5 6M8 2v4M11.5 2.5 9.5 6" />
  </>,
);

/** 设备心跳: 一台机器, 屏上一段心跳线 */
export const GHeartbeat = glyph(
  <>
    <rect x="1.75" y="2.5" width="12.5" height="9" rx="1.5" />
    <path d="M4 7h1.8l1-1.8 1.4 3.4 1-1.6H12" />
    <path d="M6 14h4" />
  </>,
);

/** CF 额度: 一朵云, 底下一条用量刻度 */
export const GQuota = glyph(
  <>
    <path d="M4.5 10a2.75 2.75 0 1 1 .6-5.43A3.5 3.5 0 0 1 11.9 5.6 2.2 2.2 0 1 1 12 10z" />
    <path d="M2.5 13.5h11" opacity={0.35} />
    <path d="M2.5 13.5h6.5" />
  </>,
);

/** 存储: 三层盘片, 最上一层亮灯 */
export const GStorage = glyph(
  <>
    <rect x="2" y="2" width="12" height="3.5" rx="1" />
    <rect x="2" y="6.25" width="12" height="3.5" rx="1" />
    <rect x="2" y="10.5" width="12" height="3.5" rx="1" />
    <circle cx="11.5" cy="3.75" r="0.9" {...DOT} />
  </>,
);

/** 站点流量: 半个地球, 一道出站的弧 */
export const GTraffic = glyph(
  <>
    <circle cx="7" cy="9" r="5" />
    <path d="M2 9h10M7 4c-1.6 1.4-1.6 8.6 0 10" />
    <path d="M10 2.5h3.5V6" />
    <path d="m13.5 2.5-3 3" />
  </>,
);

/** 一周节奏: 七根高低不一的竖条, 最高的一天实心 */
export const GRhythm = glyph(
  <>
    <path d="M2 13.5V10M4 13.5V7.5M6 13.5V9" />
    <rect x="7.25" y="3" width="1.5" height="10.5" rx="0.75" {...DOT} />
    <path d="M10 13.5V6.5M12 13.5V9.5M14 13.5V11.5" />
  </>,
);

/** 云 Agent: 一前一后两个方脑袋, 前面那个有眼睛和天线 */
export const GAgents = glyph(
  <>
    <path
      d="M10.5 4.5h2a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5h-.5"
      opacity={0.45}
    />
    <rect x="2" y="5.5" width="9" height="8" rx="2" />
    <path d="M6.5 5.5V3" />
    <circle cx="6.5" cy="2.3" r="0.9" {...DOT} />
    <circle cx="4.9" cy="9.4" r="0.85" {...DOT} />
    <circle cx="8.1" cy="9.4" r="0.85" {...DOT} />
  </>,
);

/** 资源: 两台机架, 各一盏灯 */
export const GResources = glyph(
  <>
    <rect x="2" y="2.5" width="12" height="4.5" rx="1.2" />
    <rect x="2" y="9" width="12" height="4.5" rx="1.2" />
    <path d="M4.5 4.75h3M4.5 11.25h3" />
    <circle cx="11.5" cy="4.75" r="0.9" {...DOT} />
    <circle cx="11.5" cy="11.25" r="0.9" />
  </>,
);

/** 提交全景: 斜看的三根柱子 */
export const GPanorama = glyph(
  <>
    <path d="M1.5 13.5h13" />
    <path d="M3 13.5V9l1.5-1L6 9v4.5M4.5 8v5.5" />
    <path d="M7 13.5V5l1.5-1L10 5v8.5" />
    <path d="M11 13.5V7.5l1.5-1 1.5 1v6" />
    <path d="M8.5 4v9.5" opacity={0.45} />
  </>,
);

/** 走势: 一条折线, 终点一个点 */
export const GTrend = glyph(
  <>
    <path d="M1.5 12.5 5 8.5l3 2L12.3 5" />
    <circle cx="13.2" cy="4" r="1.3" {...DOT} />
    <path d="M1.5 14.5h13" opacity={0.35} />
  </>,
);

/** 未合入分支: 主干与一条叉出去还没回来的线 */
export const GBranch = glyph(
  <>
    <path d="M4.5 2v12" />
    <path d="M4.5 10c0-3 6.5-2 6.5-5.5" />
    <circle cx="11" cy="3.3" r="1.6" {...DOT} />
  </>,
);

/** 仓库: 一本书, 书脊一个提交点 */
export const GRepo = glyph(
  <>
    <path d="M3 13V3.5A1.5 1.5 0 0 1 4.5 2H13v9.5H4.5A1.5 1.5 0 0 0 3 13a1.5 1.5 0 0 0 1.5 1.5H13" />
    <circle cx="8" cy="6.5" r="1.4" {...DOT} />
  </>,
);

/** 提交热力: 3×3 小格, 一格实心 */
export const GHeat = glyph(
  <>
    {[2, 6.5, 11].flatMap((y) =>
      [2, 6.5, 11].map((x) =>
        x === 11 && y === 6.5 ? null : (
          <rect
            key={`${x}-${y}`}
            x={x}
            y={y}
            width="3"
            height="3"
            rx="0.6"
            opacity={x + y < 9 ? 0.45 : 1}
          />
        ),
      ),
    )}
    <rect x="11" y="6.5" width="3" height="3" rx="0.6" {...DOT} />
  </>,
);

/** 足迹: 一串虚点走到终点 */
export const GFootprint = glyph(
  <>
    <path
      d="M2 13c2.5 0 2.5-4 5-4s2.5-4 5-4"
      strokeDasharray="0.1 2.6"
      strokeWidth={1.8}
    />
    <circle cx="13" cy="4" r="1.6" {...DOT} />
  </>,
);

/** 任务: 两行清单, 第一行已勾 */
export const GTasks = glyph(
  <>
    <path d="m2 4.5 1.5 1.5L6 3.5" />
    <path d="M8.5 4.75H14" />
    <rect x="2" y="9.5" width="4" height="4" rx="1" />
    <path d="M8.5 11.5H14" opacity={0.45} />
  </>,
);
