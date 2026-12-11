# 生成 README 用的动态 SVG: python3 tools/gen-readme-svg.py (在仓库根目录跑)
import base64, math, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'docs' / 'assets' / 'readme'
img = base64.b64encode((ROOT / 'docs' / 'assets' / 'hero.webp').read_bytes()).decode()
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif"
STYLE = f"""
<style>
  .bg{{fill:#f6f9fc}} .card{{fill:#ffffff;stroke:#e3e9f2}} .fg{{fill:#0f172a}} .mut{{fill:#5b6b82}}
  .ring{{stroke:#93c5fd}} .chip{{fill:#eef4ff;stroke:#c7d7f5}} .chipt{{fill:#1e3a8a}}
  .acc{{fill:#3b82f6}} .acc2{{fill:#f59e0b}} .line{{stroke:#cbd5e1}}
  @media (prefers-color-scheme: dark){{
    .bg{{fill:#0d1117}} .card{{fill:#161b22;stroke:#30363d}} .fg{{fill:#e6edf3}} .mut{{fill:#8b949e}}
    .ring{{stroke:#1f6feb}} .chip{{fill:#1c2433;stroke:#2f3d55}} .chipt{{fill:#a5c8ff}}
    .line{{stroke:#30363d}}
  }}
  text{{font-family:{FONT}}}
  .spin{{transform-origin:200px 200px;animation:spin 40s linear infinite}}
  .spinr{{transform-origin:200px 200px;animation:spin 60s linear infinite reverse}}
  .pulse{{transform-origin:200px 200px;animation:pulse 3s ease-in-out infinite}}
  .bolt{{animation:blink 2.4s ease-in-out infinite}}
  .fade{{}}
  @keyframes spin{{to{{transform:rotate(360deg)}}}}
  @keyframes pulse{{0%,100%{{opacity:.15;transform:scale(1)}}50%{{opacity:.45;transform:scale(1.06)}}}}
  @keyframes blink{{0%,100%{{opacity:.25}}50%{{opacity:1}}}}
  @keyframes fade{{to{{opacity:1}}}}
</style>"""

def hero():
    W,H=960,400
    labels=['消息','邮件','CI','GitHub','探针','网盘','插件','Agent']
    chips=[]
    for i,l in enumerate(labels):
        a=math.radians(i*45-90); r=168
        x=200+r*math.cos(a); y=200+r*math.sin(a)
        w=14*len(l)+18 if not l.isascii() else 8*len(l)+20
        chips.append(f'<g transform="translate({x:.1f},{y:.1f})"><g class="counter"><rect class="chip" x="{-w/2}" y="-13" width="{w}" height="26" rx="13"/><text class="chipt" x="0" y="5" font-size="13" text-anchor="middle" font-weight="600">{l}</text></g></g>')
    # chips stay upright: rotate container, counter-rotate each chip
    chipsvg="".join(chips).replace('<g class="counter">','<g style="transform-box:fill-box;transform-origin:center;animation:spin 60s linear infinite">')
    packets="".join(f'<circle r="4" class="{c}"><animateMotion dur="{d}s" repeatCount="indefinite" begin="{b}s" path="M200,62 a138,138 0 1,1 -0.1,0"/></circle>' for c,d,b in [('acc',6,0),('acc2',6,-2),('acc',6,-4)])
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="HX-AIOA: 消息总线 + Agent">{STYLE}
<rect class="bg" width="{W}" height="{H}" rx="24"/>
<defs><clipPath id="av"><circle cx="200" cy="200" r="118"/></clipPath></defs>
<circle class="acc pulse" cx="200" cy="200" r="132"/>
<g class="spinr"><circle class="ring" cx="200" cy="200" r="168" fill="none" stroke-width="1.5" stroke-dasharray="4 8"/>{chipsvg}</g>
<circle class="ring" cx="200" cy="200" r="138" fill="none" stroke-width="1" opacity=".6"/>
{packets}
<image href="data:image/webp;base64,{img}" x="82" y="82" width="236" height="236" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>
<circle cx="200" cy="200" r="118" fill="none" stroke="#fff" stroke-width="4"/>
<g transform="translate(420,0)">
<text class="fg fade" x="0" y="150" font-size="56" font-weight="800" letter-spacing="-1">HX-AIOA</text>
<text class="fg fade" x="0" y="198" font-size="24" font-weight="600" style="animation-delay:.2s">消息总线 + Agent, 一个人的 All In One App</text>
<text class="mut fade" x="0" y="236" font-size="16" style="animation-delay:.4s">万物皆插件 · 一套 Cloudflare 全私有部署 · 跑在免费额度里</text>
<g class="fade" style="animation-delay:.6s" transform="translate(0,268)">
<rect class="chip" width="120" height="30" rx="15"/><text class="chipt" x="60" y="20" font-size="13" text-anchor="middle">≤ 3 秒送达</text>
<rect class="chip" x="132" width="140" height="30" rx="15"/><text class="chipt" x="202" y="20" font-size="13" text-anchor="middle">安卓后台近零耗电</text>
<rect class="chip" x="284" width="120" height="30" rx="15"/><text class="chipt" x="344" y="20" font-size="13" text-anchor="middle">Web + 安卓</text>
</g></g>
</svg>'''

def arch():
    W,H=960,460
    srcs=['邮件','CI 流水线','GitHub','系统通知','探针指标','任意插件']
    out=[]
    out.append(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="HX-AIOA 架构: 适配器接入消息总线, Agent 读全局上下文">{STYLE}<rect class="bg" width="{W}" height="{H}" rx="24"/>')
    out.append(f'<text class="fg" x="32" y="44" font-size="20" font-weight="700">消息总线 + Agent</text><text class="mut" x="32" y="68" font-size="13">数据图表只是视图; 总线把一切汇在一起, Agent 作为第一公民看见全部上下文并动手</text>')
    # sources
    for i,s in enumerate(srcs):
        y=100+i*52
        out.append(f'<g class="fade" style="animation-delay:{i*.1:.1f}s"><rect class="card" x="32" y="{y}" width="150" height="38" rx="10" stroke-width="1.2"/><text class="fg" x="107" y="{y+24}" font-size="14" text-anchor="middle">{s}</text></g>')
        p=f'M182,{y+19} C260,{y+19} 270,250 350,250'
        out.append(f'<path class="line" d="{p}" fill="none" stroke-width="1.5"/><circle r="3.5" class="acc"><animateMotion dur="2.4s" begin="{-i*.4:.1f}s" repeatCount="indefinite" path="{p}"/></circle>')
    out.append('<text class="mut" x="107" y="430" font-size="12" text-anchor="middle">适配器 (插件) 接入</text>')
    # hub
    out.append('<g><rect class="card" x="350" y="170" width="260" height="160" rx="18" stroke-width="1.5"/><circle class="acc pulse" style="transform-origin:480px 250px" cx="480" cy="250" r="70" opacity=".2"/>'
               '<text class="fg" x="480" y="222" font-size="18" font-weight="700" text-anchor="middle">消息总线</text>'
               '<text class="mut" x="480" y="248" font-size="12" text-anchor="middle">Worker + Hub Durable Object</text>'
               '<text class="mut" x="480" y="268" font-size="12" text-anchor="middle">休眠 WebSocket · seq 补拉 · ack 兜底</text>'
               '<text class="mut" x="480" y="288" font-size="12" text-anchor="middle">SQLite 只存真正的消息</text>'
               '<text class="mut" x="480" y="310" font-size="11" text-anchor="middle" opacity=".8">Cloudflare 免费额度</text></g>')
    # agent
    out.append('<rect class="card" x="390" y="360" width="180" height="56" rx="14" stroke-width="1.5"/><text class="fg" x="480" y="384" font-size="15" font-weight="700" text-anchor="middle">Agent · 第一公民</text><text class="mut" x="480" y="404" font-size="11" text-anchor="middle">本地 Agent · 云 Agent · Agent GUI</text>')
    for d,(x1,x2) in enumerate([(455,455),(505,505)]):
        p=f'M{x1},330 L{x2},360' if d==0 else f'M{x1},360 L{x2},330'
        out.append(f'<path class="line" d="{p}" stroke-width="1.5"/><circle r="3.5" class="acc2"><animateMotion dur="1.2s" begin="{-d*.6}s" repeatCount="indefinite" path="{p}"/></circle>')
    # clients
    cl=[('安卓','独立 :link 进程'),('Web','电脑宽度 + 终端'),('数据图表','总览 · 资源 · 额度')]
    for i,(a,b) in enumerate(cl):
        y=130+i*90
        out.append(f'<g class="fade" style="animation-delay:{.4+i*.1:.1f}s"><rect class="card" x="770" y="{y}" width="160" height="58" rx="12" stroke-width="1.2"/><text class="fg" x="850" y="{y+25}" font-size="15" font-weight="700" text-anchor="middle">{a}</text><text class="mut" x="850" y="{y+44}" font-size="11" text-anchor="middle">{b}</text></g>')
        p=f'M610,250 C690,250 690,{y+29} 770,{y+29}'
        out.append(f'<path class="line" d="{p}" fill="none" stroke-width="1.5"/><circle r="3.5" class="acc"><animateMotion dur="1.8s" begin="{-i*.6:.1f}s" repeatCount="indefinite" path="{p}"/></circle>')
    out.append('<text class="mut" x="850" y="430" font-size="12" text-anchor="middle">双工, 服务端到屏幕 ≤ 3 秒</text>')
    out.append('</svg>')
    return "".join(out)

def three():
    W,H=960,220
    cards=[('01','只读数据图表','总览, 资源, 额度, 走势。|只要好看, 没有壁垒。','#94a3b8'),
           ('02','消息总线','和人或 Agent 交流, 邮件, CI,|通知都像适配器一样接进来。','#3b82f6'),
           ('03','Agent','第一公民, 看见全局上下文,|掌握全局协作并动手。','#f59e0b')]
    o=[f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="软件交互的三类">{STYLE}<rect class="bg" width="{W}" height="{H}" rx="24"/>']
    for i,(n,t,d,c) in enumerate(cards):
        x=32+i*304
        o.append(f'<g class="fade" style="animation-delay:{i*.25:.2f}s"><rect class="card" x="{x}" y="32" width="280" height="156" rx="16" stroke-width="1.2"/>'
                 f'<rect x="{x}" y="32" width="6" height="156" rx="3" fill="{c}"><animate attributeName="opacity" values=".4;1;.4" dur="3s" begin="{i}s" repeatCount="indefinite"/></rect>'
                 f'<text x="{x+28}" y="78" font-size="30" font-weight="800" fill="{c}">{n}</text>'
                 f'<text class="fg" x="{x+28}" y="116" font-size="20" font-weight="700">{t}</text>')
        # wrap desc
        lines=d.split('|')
        for j,l in enumerate(lines):
            o.append(f'<text class="mut" x="{x+28}" y="{146+j*20}" font-size="13">{l}</text>')
        o.append('</g>')
    o.append('</svg>'); return "".join(o)

for n,f in [('hero',hero),('architecture',arch),('interaction',three)]:
    (OUT / (n + '.svg')).write_text(f(), encoding='utf-8')
