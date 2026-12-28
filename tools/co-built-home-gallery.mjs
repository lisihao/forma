// A plain file: reading copy of the checked screenshots and measurements.
const escape = (value) =>
  String(value ?? '未测量').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
const fixed = (value) => (typeof value === 'number' ? +value.toFixed(3) : '未测量')
const table = (
  labels,
  rows,
  counts = false,
) => `<div class="scroll"><table${counts ? ' class="counts"' : ''}><thead><tr>${labels.map((t) => '<th>' + escape(t) + '</th>').join('')}</tr></thead>
<tbody>${rows.map(([k, ...values]) => `<tr><th>${escape(k)}</th>${values.map((v, i) => '<td data-label="' + escape(labels[i + 1]) + '">' + escape(v) + '</td>').join('')}</tr>`).join('')}</tbody></table></div>`

// Hallmark · shape: report · signature: the original Chrome night view and unedited contact sheets.
const style = `
:root{--paper:#f8f8f5;--ground:#e5e7e2;--ink:#192923;--muted:#526159;--accent:#205442;--band:#edf0eb;--white:#fff}
*{box-sizing:border-box}
body{margin:0;background:var(--ground);color:var(--ink);font:16px/1.65 system-ui,-apple-system,"PingFang SC",sans-serif}
a{color:inherit;text-underline-offset:4px}
a:hover{color:var(--accent)}
a:focus-visible{outline:3px solid var(--accent);outline-offset:4px}
main{max-width:1400px;margin:auto;background:var(--paper)}
nav,nav div,.links{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
nav{justify-content:space-between;padding:20px clamp(16px,4vw,64px)}
nav a{text-decoration:none}
h1,h2,h3,p,figure,ol{margin:0}
h1,h2{line-height:1.2;text-wrap:balance}
h1{font-size:clamp(44px,5vw,76px)}
h2{font-size:clamp(28px,3vw,44px)}
h3{margin:28px 0 8px}
p{max-width:66ch}
header{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);align-items:center}
header div.intro{padding:clamp(24px,4vw,72px);display:grid;gap:24px}
img,video{display:block;width:100%;height:auto}
.button{background:var(--accent);color:var(--white);padding:12px 20px;text-decoration:none;border-radius:6px}
.button:hover,.button:active{background:var(--ink);color:var(--white)}
section{padding:clamp(36px,5vw,80px) clamp(16px,5vw,80px)}
section>h2,section>p{margin-bottom:20px}
section:nth-of-type(odd){background:var(--band)}
ol{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:32px;padding-left:20px;margin:24px 0}
ol strong{display:block;margin-bottom:4px}
.gallery{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-top:24px}
.gallery.phone{grid-template-columns:repeat(4,minmax(0,1fr))}
figcaption{padding:8px 0;color:var(--muted);font-size:14px}
video{background:var(--ink);max-height:78vh}
.scroll{overflow:auto;margin:12px 0 24px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
th,td{padding:8px 12px;border-bottom:1px solid var(--ground);font-weight:400}
th:first-child{text-align:left}
thead th{font-weight:650}
small{display:block;color:var(--muted);font-size:14px;overflow-wrap:anywhere}
li{margin-bottom:12px}
footer{padding:24px clamp(16px,4vw,64px);background:var(--ink);color:var(--white)}
@media(max-width:850px){
  header{grid-template-columns:minmax(0,1fr)}
  header>a{order:-1}
  ol,.gallery,.gallery.phone{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media(max-width:560px){
  .gallery{grid-template-columns:minmax(0,1fr)}
  nav,nav div,.links{gap:12px}
  th,td{padding:8px 4px}
  table{font-size:13px;white-space:normal;overflow-wrap:anywhere}
  .counts,.counts tbody{display:block}
  .counts thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  .counts tr{display:grid;grid-template-columns:repeat(3,1fr)}
  .counts th{grid-column:1/-1;padding-top:16px}
  .counts td{text-align:left}
  .counts td::before{content:attr(data-label);display:block;color:var(--muted)}
}`

export function galleryPage(report) {
  const { images, handles, performance: perf, files } = report
  function gallery(list, phone = false) {
    return (
      `<div class="gallery${phone ? ' phone' : ''}">` +
      list
        .map((id) => {
          const src = 'screenshots/' + id + '.png'
          const text = escape(images[id].caption)
          return `<figure><a href="${src}"><img src="${src}" alt="${text}" loading="lazy"></a><figcaption>${text}</figcaption></figure>`
        })
        .join('') +
      '</div>'
    )
  }
  const quiet = Object.entries(report.quiet).map(([id, q]) => [
    id,
    fixed(q.ms),
    q.requests,
    q.draws,
    q.frames,
  ])
  const moon = report.moon.install
  const gl = Object.keys(handles.baseline).map((k) => [
    k,
    ...[handles, moon].flatMap((h) => [h.baseline[k], h.mounted[k], h.released[k]]),
  ])
  const offline = Object.entries(report.pages)
    .filter(([, p]) => p.offline)
    .map(([id, p]) => [
      id,
      p.viewport.width + ' × ' + p.viewport.height,
      p.http,
      p.models,
      p.tokens,
      p.errors,
    ])
  const timing = [
    ['CPU 绘制回调', perf?.cpuCallbackMs],
    ['绘制帧间隔', perf?.cadenceMs],
    ['GPU 计时查询', perf?.gpuMs],
  ].map(([label, m]) => [label, m?.count, m?.p50, m?.p95])
  const downloads = [
    ['Star-Cartridge', '从空挂钩开始玩'],
    ['CoBuilt-Home', '看窗边的拾星灯'],
    ['Moon-Cartridge', '试试月铃卡带'],
    ['Moon-Chime-Home', '打开接收者改造后的房间'],
  ]
    .map(
      ([id, name]) =>
        `<li><a href="${id}.html">${name} · ${id}.html</a><small>${files[id].bytes.toLocaleString('en-US')} B · SHA-256 ${escape(files[id].sha256)}</small></li>`,
    )
    .join('')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>共建一个家 · Forma Q4C-2 验收</title><style>${style}</style></head>
<body><main>
<nav><strong>Forma　/　Q4C-2</strong><div><a href="#play">体验</a><a href="#room">房间</a><a href="#remix">改造</a><a href="#data">实测</a><a href="#files">文件</a></div></nav>
<header><div class="intro"><h1>共建一个家</h1>
<p>夜航归来，把赢来的星星挂上窗钩。等天黑了，和林岚一起看它亮起来。</p>
<div class="links"><a class="button" href="Star-Cartridge.html">从空挂钩开始玩</a><a href="CoBuilt-Home.html">打开已挂灯的家</a></div></div>
<a href="screenshots/night-room.png"><img src="screenshots/night-room.png" alt="窗边的拾星灯和桌灯同时照亮书房"></a></header>
<section id="play"><h2>一局夜航，一盏窗灯</h2>
<ol><li><strong>点电视出发</strong>按 1、2、3 或点画面接星，想要提示就请林岚指路。</li>
<li><strong>带灯回家</strong>16 秒内有八次机会，接住六盏就能赢得拾星灯。</li>
<li><strong>一起布置</strong>选择「共建窗灯」，预览摆放和夜间规则，再点「采纳」。</li>
<li><strong>切换到夜晚</strong>看星灯亮起。撤销移除物件与规则，重做恢复两者。</li></ol>
${report.movie ? '<video controls preload="metadata" poster="screenshots/start.png" src="CoBuilt-Home.mp4"></video>' : ''}
${gallery(['start', 'guide', 'win', 'return', 'intent', 'preview', 'day', 'night', 'undo'])}
</section>
<section id="room"><h2>同一间书房，三种影调</h2>
<p>前三张固定全景机位和角色外观。日夜按界面选择的时段变化，与电脑时钟无关。点击任意实拍图可查看原图。</p>
${gallery(['anime', 'cinema', 'glamour', 'dusk', 'empty-night', 'night-room', 'desk', 'face', 'back', 'hook', 'redo', 'reopened'])}
</section>
<section id="remix"><h2>换张卡带，带回月光风铃</h2>
<p>作者只改了 World IR 里的卡带声明。接收者断网打开文件，用相同玩法赢得月光风铃、挂灯、撤销、重做并再导出。两个角色由独立的 Chrome 上下文模拟，尚未做外部真人测试。390 × 844 为触控模拟。</p>
${gallery(['mobile', 'moon-start', 'moon-guide', 'moon-win', 'moon-return', 'moon-intent', 'moon-preview', 'moon-day', 'moon-night', 'moon-undo', 'moon-redo', 'offline-mobile'], true)}
${gallery(['vrm', 'offline', 'moon-offline'])}
</section>
<section id="data"><h2>实际绘制与静止窗口</h2>
<p>Chrome ${escape(report.chrome)} · ${escape(report.platform)} · ${escape(perf?.adapter)}</p>
<h3>拖动画面</h3><p>回调和帧间隔取自同一次拖动。GPU 查询在相同手势的另一次拖动中单独采样。</p>
${table(['度量', '样本', 'p50 · ms', 'p95 · ms'], timing)}
<h3>静止观察</h3>
${table(['场景', '时长 · ms', 'rAF 请求', 'GL 绘制', '新增帧'], quiet)}
<h3>十类 WebGL 句柄</h3><p>各自预热后比较挂灯前、夜里亮灯时和撤销后的活跃数量。这里统计对象数，无法据此推算显存字节数。</p>
${table(['类型', '桌面起点', '挂星', '撤销', '窄屏起点', '挂月铃', '撤销'], gl, true)}
<h3>断网打开单文件</h3><p>此次共建使用本地离线提案器，模型调用和 token 消耗均为零。真实模型接口仅用协议夹具测试。</p>
${table(['页面', '尺寸', 'HTTP', '模型请求', 'Token', '错误'], offline)}
</section>
<section id="files"><h2>可直接打开的文件</h2><p>每份 HTML 都内置运行所需资源。导出时仅带走公开世界和内置角色，个人收藏、衣橱、记忆、模型文件及设置留在发送者的浏览器中。</p>
<ul>${downloads}<li><a href="verified.json">原始验收数据与截图摘要</a></li>${report.movie ? '<li><a href="CoBuilt-Home.mp4">Chrome 实拍录屏</a></li>' : ''}</ul>
<small>采集时间为 ${escape(report.started)} 至 ${escape(report.finished)}<br>源码基点 ${escape(report.source)}</small></section>
<footer>Forma · 共建一个家</footer></main></body></html>`
}
