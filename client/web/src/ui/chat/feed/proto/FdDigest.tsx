import { KitActions, KitCombo, KitFold, KitLink, KitRow, KitRowGroup, KitSection, KitStats } from "../../../kit";
import { DAY, NOW, SAMPLE } from "./fd-mock";

// 原型 (#663): 父 Agent 的周报, 汇总几个子信息流; 只拼 AIOA Kit 件
const WEEK = 7;
const CHART_H = 200;
const SOURCES = [
  { key: "linuxdo", label: "linux.do", per: [11, 9, 8, 7, 6, 7, 6] },
  { key: "price", label: "价格", per: [5, 4, 6, 5, 7, 5, 4] },
  { key: "github", label: "GitHub", per: [3, 5, 2, 6, 4, 3, 4] },
] as const;
const PICKED = [2, 1, 1, 2, 1, 1, 1];
const weekday = (i: number) => {
  const d = new Date(NOW - (WEEK - 1 - i) * DAY);
  return `${d.getMonth() + 1}-${d.getDate()}`;
};

export function DigestDetail() {
  const data = Array.from({ length: WEEK }, (_, i) => ({ day: weekday(i), ...Object.fromEntries(SOURCES.map((s) => [s.key, s.per[i]!])), picked: PICKED[i]! }));
  return (
    <div className="flex flex-col gap-4 border-t border-border pt-3">
      <KitStats
        items={[
          { label: "收到", value: 126 },
          { label: "值得看", value: 9, tone: "primary" },
          { label: "你用过", value: 4, tone: "success" },
          { label: "已失效", value: 12, tone: "muted" },
          { label: "比上周", value: "-18%", tone: "success", hint: "条数少了, 精选数持平" },
        ]}
      />
      <KitCombo
        data={data}
        bars={SOURCES.map((s) => ({ key: s.key, label: s.label }))}
        lines={[{ key: "picked", label: "值得看" }]}
        xFormatter={(e) => (e < WEEK ? weekday(e) : "")}
        lineAxisLabel="值得看 (条)"
        barAxisLabel="收到 (条)"
        tipLabel={(r) => String(r.day)}
        height={CHART_H}
      />
      <KitSection title="本周判断" summary="父 Agent 读完子信息流后的结论, 点开看依据">
        <KitRowGroup>
          <KitRow
            title="内存与固态在回落, 显卡没动"
            sub="DDR5 从高点回落 21%, SN850X 到目标价; 建议: 固态现在买, 内存再等"
            value="-21%"
            tone="success"
            open={
              <KitActions>
                <KitLink label="DDR5 32G 内存 · 价格" url="#/chat/fd-price" />
                <KitLink label="SN850X 2T · 价格" url="#/chat/fd-price" />
              </KitActions>
            }
          />
          <KitRow
            title="linux.do 福利帖少了 35%, 公益站集中关停"
            sub="本周 3 个公益 API 站下线, 剩下的都加了邀请码; 之前收藏的 2 条已标失效"
            value="-35%"
            tone="warning"
            open={<KitLink label="linux.do · 福利 (12 条)" url="#/chat/fd-linuxdo" />}
          />
          <KitRow
            title="关注的开源项目里 2 个发了大版本"
            sub="Glance 加了社区 widget 仓库; Homarr 1.x 改成拖拽配置。你的信息流可以对照它们的反馈"
            value="2 个"
            open={<KitLink label="Glance · 开源" url="#/chat/fd-oss" />}
          />
        </KitRowGroup>
      </KitSection>
      <KitFold title="子信息流" summary="3 个, 都在正常推送">
        <KitRowGroup>
          <KitRow title="linux.do" sub="福利, 开源, 资讯" facts={[{ label: "收到", value: 54 }, { label: "值得看", value: 4 }]} value="-35%" tone="warning" />
          <KitRow title="价格盯梢" sub="5 个商品" facts={[{ label: "收到", value: 36 }, { label: "到价", value: 1, tone: "success" }]} value="-12%" tone="success" />
          <KitRow title="GitHub 关注" sub="12 个仓库" facts={[{ label: "收到", value: 27 }, { label: "大版本", value: 2 }]} value="+8%" />
        </KitRowGroup>
      </KitFold>
      <p className="text-xs text-muted-foreground">{SAMPLE}数据; 子信息流的条目仍在各自的群里, 这里只放结论与链接。</p>
    </div>
  );
}
