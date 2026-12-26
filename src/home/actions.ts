import { hasLocalBackend } from '../site-url'
import { type UI, cm, clamp, round } from './context'
import { author, ledger, toolPanel } from './author'
import { basket, showDetails } from './catalogue'
import { roomPanel, sourcePanel, limits } from './imports'
import { priceOf, label, sizeOf, yuan } from './selection'
import { button, close, el, group, help, notice, open, para, row, sub } from './ui'
import { partLabel } from '../spatial/upholstery'
import { partRect, worldPiece } from '../spatial/soft-parts'
import { assess } from '../spatial/floor'
import { movable } from '../spatial/layout'
import { readTrialIntent } from '../spatial/trial-intent'
import { type GuideAction } from '../spatial/motion'

export function turn(ui: UI, sign: number) {
  const r = ui.focus()
  if (ui.part) {
    const p = worldPiece(r.actor.model.pieces[ui.part.index], r.object.pose)
    ui.commit({
      op: 'drop',
      ...ui.part,
      x: p.x,
      z: p.z,
      yaw: p.yaw + (sign * Math.PI) / 8,
      flat: Math.abs(p.tilt - Math.PI / 2) < 0.001,
    })
  } else {
    const p = r.object.pose
    ui.commit({ op: 'move', id: r.id, pose: { ...p, yaw: p.yaw + (sign * Math.PI) / 12 } })
  }
}
export function smallMove(ui: UI, dx: number, dz: number) {
  const r = ui.focus()
  if (ui.part) {
    const p = worldPiece(r.actor.model.pieces[ui.part.index], r.object.pose)
    ui.commit({
      op: 'drop',
      ...ui.part,
      x: p.x + dx,
      z: p.z + dz,
      yaw: p.yaw,
      flat: Math.abs(p.tilt - Math.PI / 2) < 0.001,
    })
  } else {
    const p = r.object.pose
    ui.commit({ op: 'move', id: r.id, pose: { ...p, x: p.x + dx, z: p.z + dz } })
  }
}
export function parts(ui: UI) {
  const row = ui.focus(),
    { model } = row.actor
  const original = ui.session.world.kernel.model(row.item.key)
  const list = model.pieces.flatMap((p, index) => {
    if (!movable(p)) return []
    const attached = ui.session.world.state.layout.parts.find(
      (b) => b.id === row.id && b.index === index,
    )
    const where =
      attached?.host === null
        ? '地面'
        : attached && attached.host !== row.id
          ? '另一件家具'
          : attached
            ? '已移动'
            : '原位'
    return [
      button(
        partLabel(original, index) + ' · ' + where,
        () => {
          close()
          ui.take(row.id, index)
        },
        'choice',
        'Hand',
      ),
    ]
  })
  open(
    '拿起部件',
    help('也可以直接长按坐垫或靠垫，再拖到地板或另一张沙发。部件所有权留在原商品上。'),
    ...list,
    button('全部归位', () => {
      ui.part = undefined
      ui.commit({ op: 'return', id: row.id })
      close()
    }),
  )
}
export function onFloor(ui: UI) {
  const row = ui.focus(),
    part = ui.part!
  const rect = row.actor.model.shape,
    p = row.actor.pose
  const room = ui.view.room
  const z = Math.max(0.4, p.z - rect.d / 2 - 0.47)
  ui.commit({
    op: 'drop',
    ...part,
    x: clamp(p.x - 0.46, 0.45, room.w - 0.45),
    z,
    yaw: p.yaw + 0.38,
    flat: true,
    host: null,
  })
}
export function restorePiece(ui: UI) {
  if (!ui.part) return
  const change = ui.part
  ui.part = undefined
  ui.commit({ op: 'return', ...change })
}
/** Use the kernel's resolved world part and the same clearance margin as layout projection. */
export function looseObstructions(ui: UI) {
  const world = ui.session.world,
    layout = world.state.layout,
    room = ui.view.room
  if (!room.route.length) return []
  return layout.parts.flatMap((binding) => {
    if (binding.host !== null) return []
    const row = ui.view.rows.find((r) => r.id === binding.id)
    if (!row) return []
    const piece = world.kernel.piece(layout, binding)
    const gap = assess({ ...room, obstacles: [] }, partRect(piece)).gap
    const margin = gap - room.clearance / 2 - world.kernel.definition.uncertainty
    return margin < -1e-9
      ? [{ row, binding, margin, label: partLabel(world.kernel.model(row.item.key), binding.index) }]
      : []
  })
}
export function layoutPanel(ui: UI) {
  const focus = ui.focus(),
    room = ui.view.room,
    w = ui.session.world
  const condition = !focus.inside
    ? '超出房间'
    : focus.overlap
      ? '占地相交'
      : focus.loose
        ? '散垫冲突'
        : focus.blocked
          ? '挡住通道'
          : '位置合规'
  const offer = (extra: number, multiple = false) => {
    const proposal = w.preview({
      op: 'place',
      ids: multiple ? ui.view.rows.map((r) => r.id) : [focus.id],
      extra,
    })
    close()
    ui.confirm(proposal)
  }
  const pose = (x: number, z: number, yaw = 0) => {
    const proposal = w.preview({ op: 'move', id: focus.id, pose: { x, z, yaw } })
    close()
    ui.confirm(proposal)
  }
  open(
    '调整摆位',
    el('p', condition, 'lead'),
    row('通道预留全宽', cm(room.clearance) + ' cm'),
    row('离通道边线的净余量', cm(focus.margin) + ' cm'),
    help('净余量已扣除单侧 ' + cm(ui.session.home.error) + ' cm 误差。负值表示侵入。'),
    group(
      button('找最近可行位置', () => offer(0), 'primary'),
      button('多留 10 cm', () => offer(0.1)),
    ),
    ...(ui.view.rows.length > 1 && ui.view.rows.length <= 4
      ? [button('一起调整 ' + ui.view.rows.length + ' 件', () => offer(0, true))]
      : []),
    sub('试试不同位置'),
    group(
      button('靠窗', () => pose(0.01, room.d * 0.53, Math.PI / 2)),
      button('靠后墙', () => pose(room.w * 0.44, room.d)),
      button('居中', () => pose(room.w / 2, room.d / 2)),
    ),
    group(
      button('移到通道上', () => pose(room.route[0].x, room.d * 0.5)),
      button('转 90°', () =>
        pose(focus.object.pose.x, focus.object.pose.z, focus.object.pose.yaw + Math.PI / 2),
      ),
    ),
    help('拖动可以直接试错。自动建议仅在有限候选中搜索，采纳前复核占地、障碍和通道。'),
    ...looseObstructions(ui)
      .filter((v) => v.row.id === focus.id)
      .map((v) =>
        button(
          '归位' + v.label,
          () => {
            ui.commit({ op: 'return', id: v.binding.id, index: v.binding.index })
            close()
          },
          'choice',
        ),
      ),
    ...ui.view.rows.map((r) =>
      button(
        (r === focus ? '当前 · ' : '') + r.item.name + ' · ' + (r.fits && !r.loose ? '合规' : '有冲突'),
        () => {
          ui.commit({ op: 'focus', id: r.id })
          close()
        },
        'choice',
      ),
    ),
    button(
      '移出选中物件',
      () => {
        ui.part = undefined
        ui.commit({ op: 'remove', id: focus.id })
        close()
      },
      'action',
      'Trash2',
    ),
  )
}
export function inspectAisle(ui: UI) {
  const conflict = looseObstructions(ui)[0]?.row ?? ui.view.rows.find((e) => !e.fits || e.loose)
  if (conflict && conflict !== ui.view.focus) ui.commit({ op: 'focus', id: conflict.id })
  if (!ui.view.focus) return limits(ui)
  layoutPanel(ui)
}
export function speakProduct(ui: UI) {
  const r = ui.focus(),
    i = ui.choice(r.item.key).item
  const amount = r.item.priceFen
  const budget = ui.session.world.state.budgetFen
  const diff =
    amount == null
      ? '价格还需确认。'
      : amount > budget
        ? '比单件预算高 ' + yuan((amount - budget) / 100) + '。'
        : '在单件预算内。'
  ui.say(
    label(i) +
      '，' +
      priceOf(i) +
      '。' +
      sizeOf(i) +
      '，' +
      diff +
      (r.fits ? '这处摆位可行。' : '这里有空间冲突。'),
    'explain',
  )
}
export function guidePanel(ui: UI) {
  if (!ui.visible) {
    open(
      '导购林岚',
      para('让林岚在房间里走动、介绍商品，并对着真实坐垫试坐。'),
      button(
        '请她进来',
        () => {
          close()
          ui.present(true)
          ui.show('room')
        },
        'primary',
      ),
    )
    return
  }
  const phase = ui.stage.motion?.phase,
    isSit = phase === 'seated',
    acting = phase && phase !== 'standing' && !isSit
  const invoke = (name: GuideAction) => {
    close()
    ui.agent(name)
  }
  const stop = button('停下', () => invoke('stop'), 'primary', 'CircleStop')
  const nodes = [
    el('p', isSit ? '我正坐在这张沙发上。' : '想先看哪一件？', 'lead'),
    help('把林岚拖到空地，她会走过去。拖到沙发上，她会找一块完整坐垫试坐。'),
  ]
  if (acting) nodes.push(stop)
  else if (ui.view.focus)
    nodes.push(
      group(
        button(
          isSit ? '站起来' : '坐下试试',
          () => invoke(isSit ? 'stand' : 'sit'),
          'primary',
          'Armchair',
        ),
        button(
          '介绍这款',
          () => {
            close()
            speakProduct(ui)
          },
          'action',
          'MessageCircle',
        ),
      ),
    )
  if (!acting && !isSit)
    nodes.push(
      group(
        button('走近一点', () => invoke('come'), 'action', 'Footprints'),
        button('回到旁边', () => invoke('aside')),
      ),
      button('帮我看看哪里挡路', () => invoke('point'), 'choice'),
    )
  nodes.push(
    sub('看看她的反应'),
    group(
      button(
        '笑一个',
        () => {
          close()
          ui.show('face')
          ui.say('好呀。这次想看看哪种摆法？', 'delighted')
        },
        'action',
        'Smile',
      ),
      button('好奇', () => {
        close()
        ui.show('face')
        ui.say('你打算让沙发面向窗户，还是靠墙？', 'curious')
      }),
      button('担心', () => {
        close()
        ui.show('face')
        ui.say('先留好通道，再试试转角的方向吧。', 'concerned')
      }),
    ),
    button(ui.mode === 'face' ? '回到客厅' : '看近景', () => {
      close()
      ui.show(ui.mode === 'face' ? 'room' : 'face')
    }),
    button(ui.voice() ? '关闭本机朗读' : '开启本机朗读', () => {
      ui.toggleVoice()
      close()
    }),
    button('暂时隐藏导购', () => {
      close()
      ui.present(false)
    }),
    help(
      '优先使用本机普通话语音。原创人物由 Google GNM Body 4.0 驱动，走动和表情由本地动画控制。软硬和舒适度请以实物为准。',
    ),
  )
  open('林岚 · 家居顾问', ...nodes)
}
export function more(ui: UI) {
  open(
    '房间操作',
    button('和林岚交谈', () => guidePanel(ui), 'choice', 'UserRound'),
    button('给房间做新工具', () => toolPanel(ui), 'choice', 'Sparkles'),
    button('更换照片与标定', () => roomPanel(ui), 'choice', 'ImagePlus'),
    button('读取商品页面', () => sourcePanel(ui), 'choice', 'Globe2'),
    button('预算和通道', () => limits(ui), 'choice', 'SlidersHorizontal'),
    ...(ui.view.focus
      ? [
          button('摆放与移除', () => layoutPanel(ui), 'choice', 'Move3d'),
          button('拿起部件', () => parts(ui), 'choice', 'Hand'),
        ]
      : []),
    button('框架与开销', () => ledger(ui), 'choice', 'SquareCode'),
    help(
      '拖家具改变位置，拖空白向左右看。拖动林岚到地面或沙发上，让她走过去或坐下。滚轮缩放，按住 Shift 拖动可平移。方向键每次移动 5 cm，Q / E 旋转。长按垫子后拖动。',
    ),
  )
}
export const brief =
  '帮我把这个网站上所有适合我客厅的沙发放进来，让我试试不同的摆放方式。超过两万元的放到旁边，挡住通道的标红。'
export function prompts(ui: UI) {
  const ask = (s: string) =>
    button(
      s,
      () => {
        close()
        request(ui, s)
      },
      'choice',
    )
  open(
    '告诉 Forma 你想做什么',
    ask(brief),
    ask('请林岚坐到这张沙发上'),
    ask('请带我看看哪里挡路'),
    ask('把沙发往左移 25 厘米'),
    button('做一个能记住布局的新工具', () => toolPanel(ui), 'choice', 'Sparkles'),
    button('从网页带来新的商品', () => sourcePanel(ui), 'choice', 'Globe2'),
    help('房间操作使用本地指令，现场新工具可以交给本机小模型生成，再由框架检查。'),
  )
}
export function request(ui: UI, raw: string) {
  const text = raw.trim()
  if (!text) return prompts(ui)
  if (/^https:\/\//.test(text)) {
    sourcePanel(ui)
    const input = document.querySelector<HTMLInputElement>('#contents input[type=url]')
    if (input) input.value = text
    return
  }
  if (/每次|保存在|记住|变化时|移动后|如果|做.{0,5}工具/.test(text)) {
    if (!hasLocalBackend()) return author(ui, text, 'rule')
    return author(ui, text, 'model')
  }
  if (/下单|支付|付款|删除|清空|购买/.test(text)) throw Error('这个原型只支持本机试摆与购物篮')
  const trial = readTrialIntent(text)
  if (trial) {
    const w = ui.session.world
    const { budgetFen = w.state.budgetFen, clearance = w.state.clearance } = trial
    if (budgetFen !== w.state.budgetFen || clearance !== w.state.clearance)
      ui.commit({ op: 'rules', budgetFen, clearance })
    const n = ui.session.options.filter((o) => o.status === 'ready').length
    const rest = ui.session.options.filter((o) => o.status === 'aside').length
    ui.multi = false
    ui.show('room')
    const valid = ui.session.options.find((o) => o.status === 'ready')
    if (!ui.view.rows.length && valid) ui.choose(valid.key)
    const missing = ui.session.options.length - n - rest
    const msg =
      '已读 ' +
      ui.session.options.length +
      ' 款，' +
      n +
      ' 款在 ' +
      yuan(budgetFen / 100) +
      ' 内可逐件试摆，' +
      rest +
      ' 款超预算放在右边。' +
      (missing ? missing + ' 款仍需核实。' : '') +
      '通道预留 ' +
      cm(clearance) +
      ' 厘米，冲突处会标红。'
    if (ui.visible && ui.stage.motion) ui.say(msg, 'explain')
    else notice(msg, false, 6200)
    return
  }
  if (
    /^(?:请|让)?(?:林岚|她)?(?:坐下(?:试试)?|坐到这张沙发上|试坐|坐一下|坐沙发)[吧。！]?$/u.test(text)
  )
    return ui.agent('sit')
  if (/^(?:请|让)?(?:林岚|她)?(?:起身|站起来|站起)[吧。！]?$/.test(text)) return ui.agent('stand')
  if (/^(?:请|让)?(?:林岚|她)?(?:走过来|过来|走近一点)[吧。！]?$/.test(text)) return ui.agent('come')
  if (/^(?:请|让)?(?:林岚|她)?(?:停下|停止)[吧。！]?$/.test(text)) return ui.agent('stop')
  if (/^(?:请|让)?(?:林岚|她)?(?:笑一个|微笑)[吧。！]?$/.test(text)) {
    ui.show('face')
    ui.say('当然。我们可以换个角度看看。', 'delighted')
    return
  }
  if (/^(?:介绍一下|介绍这款|看价格|多少钱)[？。！]?$/.test(text)) return speakProduct(ui)
  if (
    /^(?:请)?(?:带我|帮我)?(?:看看|看一下|找出|指出)?(?:哪里挡路|挡路的地方|挡路了吗|通道怎么样)[？。！]?$/.test(
      text,
    )
  )
    return ui.agent('point')
  if (/^(?:购物车|购物篮|清单)$/.test(text)) return basket(ui)
  if (/^(?:放入|加入|添加到)(?:购物篮|购物车)$/.test(text))
    return ui.commit({ op: 'basket', id: ui.focus().id, include: true })
  if (/^(?:看细节|放大看看)$/.test(text)) return ui.show('inspect')
  if (text === '俯视') return ui.show('plan')
  if (text === '查看商品') return showDetails(ui, ui.focus().item.key)
  const move = text.match(
    /^(?:把)?(?:这张)?(?:沙发|家具)?(?:往|向)?([左右前后])移(?:动)?\s*(\d+(?:\.\d+)?)\s*(厘米|米|cm|m)[。！]?$/i,
  )
  if (move) {
    const n = Number(move[2]) * (/^(米|m)$/i.test(move[3]) ? 1 : 0.01)
    if (n <= 0 || n > 20) throw Error('请给出 20 米以内的正距离')
    const r = ui.focus(),
      p = r.object.pose
    return ui.confirm(
      ui.session.world.preview({
        op: 'move',
        id: r.id,
        pose: {
          ...p,
          x: p.x + (move[1] === '左' ? -n : move[1] === '右' ? n : 0),
          z: p.z + (move[1] === '前' ? -n : move[1] === '后' ? n : 0),
        },
      }),
    )
  }
  const change = text.match(
    /^(?:把)?(?:单件)?(?:预算|价格上限)(?:改成|调到|设为)?\s*(\d+(?:\.\d{1,2})?)(万)?元?$/,
  )
  if (change) {
    const value = Math.round(Number(change[1]) * (change[2] ? 1e6 : 100))
    ui.commit({ op: 'rules', budgetFen: value, clearance: ui.view.room.clearance })
    notice('预算已调整至 ' + yuan(value / 100))
    return
  }
  const find = ui.session.choices.filter(
    (c) => c.item.name.toLowerCase() === text.toLowerCase() || c.item.sku === text,
  )
  if (find.length === 1) return ui.choose(find[0].item.id)
  if (find.length > 1) throw Error('有多个同名款式，请点选具体规格')
  toolPanel(ui, text)
}
export function confirmText(ui: UI) {
  const f = ui.view.focus
  return f
    ? f.item.name +
        ' · ' +
        (ui.view.clear
          ? '余量 ' + round(f.margin * 100) + ' cm'
          : !f.inside
            ? '超出房间'
            : f.overlap
              ? '占地相交'
              : '存在冲突')
    : '空布局'
}
