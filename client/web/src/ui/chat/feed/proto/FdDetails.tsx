import { Sparkline } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { BellOff, ThumbsUp } from "lucide-react";
import { sparkShape } from "../../../../core/pview-fmt";
import { KitActions, KitCombo, KitFacts, KitFold, KitLink, KitMedia, KitNotice, KitRow, KitRowGroup, KitSection, KitStats, KitTable, TONE } from "../../../kit";
import { dayOf, GH, GLANCE_IMG, pct, PRICES, SAMPLE, verdictOf, yuan, type PriceSeries } from "./fd-mock";

// 原型 (#663): 信息流卡片点开后的详情, 只拼 AIOA Kit 与 HX-UI 件
const SPARK_H = 36;
const CHART_H = 220;
const TICK_EVERY = 15;
const PRICE = "price";
const LOW = "low";
// KitCombo 的纵轴从 0 起, 价格会被压成一条平线; 减去一个整数底再画, 刻度与读数加回来
const FLOOR_STEP = 50;

/** 收起时: 一条迷你走势 + 现价 / 低点 / 变化。 */
export function PriceMini({ s }: { s: PriceSeries }) {
  const v = verdictOf(s);
  const down = v.cur <= v.start;
  return (
    <div className="flex flex-col gap-1.5">
      <Sparkline values={sparkShape(s.values)} color={down ? TONE.success : TONE.warning} height={SPARK_H} animate={false} />
      <KitFacts
        items={[
          { label: "现价", value: yuan(v.cur) },
          { label: "90 天低点", value: yuan(v.low) },
          { label: "90 天", value: `${down ? "" : "+"}${pct(v.cur / v.start - 1)}`, tone: down ? "success" : "warning" },
        ]}
      />
    </div>
  );
}

/** 点开: 判断一句话, 关键数字, 90 天图 (低点虚线, 高点参考线), 来源。 */
export function PriceDetail({ s, links }: { s: PriceSeries; links: { label: string; url: string }[] }) {
  const v = verdictOf(s);
  const base = Math.floor(v.low / FLOOR_STEP) * FLOOR_STEP;
  const data = s.values.map((x, i) => ({ day: dayOf(s, i), [PRICE]: x - base, [LOW]: v.low - base }));
  return (
    <div className="flex flex-col gap-4 border-t border-border pt-3">
      <KitNotice tone={v.advice === "买" ? "success" : "warning"} title={`建议: ${v.advice}`}>
        先涨 {pct(v.rise)} 后回落 {pct(v.fall)}, 仍高于 90 天低点 {pct(v.aboveLow)}; 回落还没停, 等它接近 {yuan(Math.round(v.low * 1.05))} 再买。
      </KitNotice>
      <KitStats
        items={[
          { label: "现价", value: yuan(v.cur) },
          { label: `90 天低点 (${v.lowAt})`, value: yuan(v.low), tone: "success" },
          { label: `近期高点 (${v.peakAt})`, value: yuan(v.peak), tone: "danger" },
          { label: "高于低点", value: `+${pct(v.aboveLow)}`, tone: "warning" },
        ]}
      />
      <KitCombo
        data={data}
        bars={[]}
        lines={[
          { key: PRICE, label: "到手价", color: TONE.primary },
          { key: LOW, label: "90 天低点", color: TONE.success, dashed: true },
        ]}
        limit={{ value: v.peak - base, label: `近期高点 ${yuan(v.peak)}` }}
        ticks={Array.from({ length: Math.floor(s.values.length / TICK_EVERY) + 1 }, (_, i) => i * TICK_EVERY)}
        xFormatter={(e) => dayOf(s, Math.min(e, s.values.length - 1))}
        lineFormatter={(x) => yuan(x + base)}
        barFormatter={() => ""}
        lineAxisLabel="到手价 (元)"
        tipLabel={(r) => String(r.day)}
        tipValue={(_, x) => yuan(x + base)}
        height={CHART_H}
        axisWidth={64}
      />
      <KitSection title="来源">
        <KitActions>
          {links.map((l) => (
            <KitLink key={l.label} label={l.label} url={l.url} />
          ))}
        </KitActions>
      </KitSection>
    </div>
  );
}

const ASKS = [
  { title: "页面自动刷新, 不用手动刷新", sub: "Homepage, Homarr 已有 (按 widget 轮询); Glance FAQ 写明要刷新页面", n: 41, has: true },
  { title: "拖拽编辑布局, 不改 YAML", sub: "Homarr 已有 (主打 No YAML, 拖拽配置)", n: 28, has: true },
  { title: "登录与多用户", sub: "Homarr 自带登录; Homepage 与 Glance 都要靠反代", n: 17, has: true },
  { title: "手机端推送通知", sub: "四个都没有, 都是打开才看", n: 12, has: false },
];

/** 开源项目点开: 解决什么, 能做什么, README 图, 同类对比, 用户反馈。 */
export function OssDetail() {
  return (
    <div className="flex flex-col gap-4 border-t border-border pt-3">
      <div className="grid gap-4 [grid-template-columns:minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="flex flex-col gap-4">
          <KitSection title="解决什么">
            <p className="text-sm text-muted-foreground">订阅的东西散在 RSS, Reddit, HN, YouTube, 行情和自己的服务里, 每天要开十几个标签页; Glance 把它们排进一页, 一次看完。</p>
          </KitSection>
          <KitSection title="能做什么">
            <div className="flex flex-wrap gap-1">
              {["RSS", "Reddit", "Hacker News", "YouTube", "行情", "Docker 状态", "自定义 widget", "主题"].map((t) => (
                <Badge key={t} variant="outline">
                  {t}
                </Badge>
              ))}
            </div>
            <KitFacts
              items={[
                { label: "语言", value: "Go" },
                { label: "部署", value: "单文件 <20MB / Docker" },
                { label: "协议", value: "AGPL-3.0" },
              ]}
            />
          </KitSection>
        </div>
        <KitMedia url={GLANCE_IMG} alt="Glance README 截图" />
      </div>
      <KitSection title="同类对比" summary="Star 与最近提交取自 GitHub (12-13)">
        <KitTable
          cols={["项目", "Star", "最近提交", "主打", "比 Glance 多"]}
          rows={[
            ["Glance", "38.6k", "12-12", "信息流聚合, 轻量", "-"],
            ["Homepage", "34.1k", "12-11", "服务 API 与 Docker 集成", "服务状态 widget 更全"],
            ["Dashy", "27.2k", "12-11", "状态检查, 图标包, 可视化编辑", "界面里改配置"],
            ["Homarr", "5.5k", "12-13", "拖拽配置, 80+ 集成", "登录, 不写 YAML"],
          ]}
        />
      </KitSection>
      <KitFold title="用户反馈" summary={`${SAMPLE}: 正面 72% · 4 个高频需求, 3 个竞品已有`} defaultOpen>
        <div className="flex flex-col gap-3">
          <KitStats
            items={[
              { label: "正面", value: "72%", tone: "success" },
              { label: "中性", value: "18%" },
              { label: "负面", value: "10%", tone: "danger" },
              { label: "近 30 天讨论", value: "214" },
            ]}
          />
          <KitRowGroup>
            {ASKS.map((a) => (
              <KitRow key={a.title} title={a.title} sub={a.sub} value={`${a.n} 次`} badges={[a.has ? { text: "竞品已有", tone: "warning" } : { text: "都没有", tone: "primary" }]} />
            ))}
          </KitRowGroup>
          <KitNotice tone="primary" title="对你的影响">
            AIOA 信息流是推送式的, 正好是这四个都缺的 "有新的就到手机"; 前两条需求说明 "不用刷新" 和 "不写配置" 是用户最在意的, 你的发送者卡片也该默认不用配。
          </KitNotice>
          <KitActions>
            <KitLink label="Glance issues" url={`${GH}glanceapp/glance/issues`} />
            <KitLink label="Homarr" url={`${GH}homarr-labs/homarr`} />
            <KitLink label="Homepage" url={`${GH}gethomepage/homepage`} />
          </KitActions>
        </div>
      </KitFold>
    </div>
  );
}

/** 主动推送: 为什么推 (触发与证据), 要点, 来源, 反馈。 */
export function CareDetail() {
  return (
    <div className="flex flex-col gap-4 border-t border-border pt-3">
      <KitNotice tone="default" title="为什么推给你">
        你上周 (12-08) 在 "日常" 群里提到 "感冒了, 嗓子疼, 这两天在家"; 本周本地降温 8°C, 全国流感阳性率连续上升, 所以把恢复期要注意的事和报销规则整理给你。
      </KitNotice>
      <KitFacts
        items={[
          { label: "触发", value: "你的消息 12-08" },
          { label: "依据", value: "流感周报 + 本地天气" },
          { label: "把握", value: "中", tone: "warning" },
          { label: "有效到", value: "12-20" },
        ]}
      />
      <KitSection title="要点">
        <KitRowGroup>
          <KitRow title="什么时候该去医院" value="3 天" sub="高烧超过 3 天, 呼吸急促, 或好转后又发烧: 别再拖, 直接去发热门诊。" />
          <KitRow title="门诊报销怎么用" value="60%" sub={`${SAMPLE}: 职工医保门诊统筹, 二级医院起付线后报 60%; 抗原检测与抗病毒药在目录内, 记得刷医保卡。`} />
          <KitRow title="这周少做的事" value="1 周" sub="恢复期一周内别剧烈运动; 降温天出门戴口罩, 家里有人发烧就分开用餐具。" />
        </KitRowGroup>
      </KitSection>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <KitActions>
          <KitLink label="证据: 你 12-08 的消息" url="#/chat" />
          <KitLink label="中国疾控中心 流感监测" url="https://ivdc.chinacdc.cn/cnic/" />
        </KitActions>
        <KitActions>
          <Button size="xs" variant="ghost">
            <ThumbsUp />
            有用
          </Button>
          <Button size="xs" variant="ghost">
            <BellOff />
            别再推健康类
          </Button>
        </KitActions>
      </div>
    </div>
  );
}

export const priceOf = (key: string) => PRICES[key];
