import { Check, RotateCcw, Trash2 } from 'lucide'
import type { ActorCue } from '../plugins/types'
import type { ActorLook } from '../composer/appearance'
import type { StudioSession } from '../composer/studio'
import type { Framing } from './portrait'
import type { CompanionLooks, editableLook, fittingDraft } from './companion-looks'
import { btn, button, el, icon, message } from '../studio/controls'

type Room = {
  draft: ReturnType<typeof fittingDraft>
  store: CompanionLooks
  key: string
  error: string
}
type EditorContext = {
  panel: HTMLElement
  current: () => StudioSession
  refresh: () => void
  close: () => void
  frameAt: (frame: Framing, angle?: number) => void
  emote: (cue: ActorCue) => void
  frame: () => Framing
  angle: () => number
}
function row(className: string, name: string) {
  const group = el('div', undefined, className)
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', name)
  return group
}
export function editor(
  desc: NonNullable<ReturnType<typeof editableLook>>,
  binding: Room,
  done: HTMLButtonElement,
  owner: AbortController,
  context: EditorContext,
) {
  const { panel, refresh, current, close, frameAt } = context
  const { draft, store } = binding
  const sync: ((look: ActorLook, style: ActorLook) => void)[] = []
  const nav = row('look-nav', '试衣间分区')
  const body = el('div', undefined, 'look-scroll')
  const tools = row('look-actions', '试穿草稿')
  const note = el('p', binding.error || store.warning, 'companion-note')
  note.setAttribute('role', 'status')
  const sections: { host: HTMLElement; button: HTMLButtonElement }[] = []
  const section = (id: string, title: string, label = title) => {
    const host = el('section', undefined, 'look-section')
    host.id = 'look-' + id
    host.append(el('h3', title))
    const go = button(label, () => {
      body.scrollTop = host.offsetTop
      if (id === 'sculpt') frameAt('face')
      if (id === 'wardrobe') frameAt('full')
    })
    go.id = 'look-nav-' + id
    go.setAttribute('aria-controls', host.id)
    sections.push({ host, button: go })
    nav.append(go)
    body.append(host)
    return host
  }
  const indicate = () => {
    const selected = sections.findLast((s) => s.host.offsetTop <= body.scrollTop + 8)
    for (const item of sections) item.button.setAttribute('aria-pressed', String(item === selected))
  }
  body.onscroll = indicate
  const commit = () => {
    if (draft.apply()) refresh()
  }
  const cancel = button('取消', () => {
    draft.cancel()
    update()
  })
  cancel.id = 'look-cancel'
  const compare = button('', () => {
    draft.compare(draft.phase !== 'original')
    update()
  })
  compare.id = 'look-compare'
  const confirm = button('确认应用', commit, Check, 'primary')
  confirm.id = 'look-apply'
  tools.append(compare, cancel, confirm)
  done.onclick = () => {
    if (draft.phase === 'preview') commit()
    close()
  }
  // During try-on, Undo shows the original and Redo returns to the trial.
  // This comparison never appends to or consumes the Workspace history.
  const undo = btn('undo'),
    redo = btn('redo')
  const history = (b: HTMLButtonElement, original: boolean) => {
    const title = b.title
    const reset = () => {
      b.title = title
      b.setAttribute('aria-label', title)
      b.disabled = current().status !== 'idle' || !(original ? current().canUndo : current().canRedo)
    }
    owner.signal.addEventListener('abort', reset, { once: true })
    b.addEventListener(
      'click',
      (event) => {
        if (draft.phase === 'idle') return
        event.stopImmediatePropagation()
        draft.compare(original)
        update()
      },
      { capture: true, signal: owner.signal },
    )
    sync.push(() => {
      if (draft.phase === 'idle') return reset()
      b.disabled = (draft.phase === 'original') === original
      b.title = original ? '对比原造型' : '回到试穿'
      b.setAttribute('aria-label', b.title)
    })
  }
  history(undo, true)
  history(redo, false)
  function update() {
    const current = draft.look
    const style = desc.resolve?.(current) ?? current
    for (const show of sync) show(current, style)
    panel.dataset.trial = draft.phase
    body.inert = draft.phase === 'original'
    confirm.disabled = draft.phase !== 'preview'
    compare.disabled = cancel.disabled = draft.phase === 'idle'
    compare.textContent = draft.phase === 'original' ? '回到试穿' : '对比原样'
    compare.setAttribute('aria-pressed', String(draft.phase === 'original'))
    done.textContent = draft.phase === 'preview' ? '应用并返回' : '返回空间'
    done.setAttribute('aria-label', done.textContent)
  }
  function change(patch: ActorLook) {
    if (!draft.valid()) return
    const next = { ...draft.look, ...patch }
    delete next.profileId
    draft.change(next)
    update()
  }
  if (desc.morphGroups.length) {
    const sculpt = section('sculpt', '塑形')
    // A preset may describe the whole silhouette. Present it before
    // detailed dials; palette-only adapters keep their existing layout.
    if (desc.presets.some((item) => item.value.morphs)) {
      const profiles = row('companion-presets', '起始造型')
      profiles.classList.add('look-profiles')
      for (const item of desc.presets) {
        const b = button(item.label, () => {
          draft.change(structuredClone(item.value))
          update()
          frameAt('face', context.angle())
        })
        b.id = 'companion-preset-' + item.id
        b.dataset.preset = item.id
        if (item.sample) b.style.setProperty('--sample', item.sample)
        sync.push((_, style) => {
          const m = style.morphs ?? {},
            baseline = item.value.morphs ?? {}
          b.setAttribute(
            'aria-pressed',
            String(
              [...new Set([...Object.keys(m), ...Object.keys(baseline)])].every(
                (id) => (m[id] ?? 0) === (baseline[id] ?? 0),
              ) && desc.colors.every((c) => style[c.id] === item.value[c.id]),
            ),
          )
        })
        profiles.append(b)
      }
      sculpt.append(profiles)
    }
    if (desc.expressions?.length) {
      const emotes = row('companion-outfits', '试演表情')
      for (const { cue, label } of desc.expressions) {
        const b = button(label, () => context.emote(cue))
        b.dataset.expression = cue.id
        emotes.append(b)
      }
      sculpt.append(emotes)
    }
    for (const group of desc.morphGroups) {
      const set = row('look-sliders', group.label)
      for (const field of group.sliders) {
        const input = el('input')
        input.type = 'range'
        input.id = 'morph-' + field.id
        input.dataset.morph = field.id
        input.min = String(field.min)
        input.max = String(field.max)
        input.step = String(field.step)
        const name = el('label', field.label)
        name.htmlFor = input.id
        const slide = (value: number) => {
          const morphs = { ...draft.look.morphs, [field.id]: value }
          if (value === field.default) delete morphs[field.id]
          change({ morphs: Object.keys(morphs).length ? morphs : undefined })
          if (group.id === 'body' && context.frame() === 'face') frameAt('half', context.angle())
        }
        const reset = button('', () => slide(field.default))
        reset.title = '复原' + field.label
        reset.setAttribute('aria-label', reset.title)
        reset.dataset.reset = field.id
        input.oninput = () => slide(input.valueAsNumber)
        const line = el('div', undefined, 'look-slider')
        line.append(name, input, reset)
        set.append(line)
        sync.push((look) => {
          const value = look.morphs?.[field.id] ?? field.default
          input.value = String(value)
          reset.textContent = (value > 0 ? '+' : '') + value.toFixed(2)
          reset.disabled = value === field.default
        })
      }
      sculpt.append(set)
    }
  }
  if (desc.garmentSlots.length || desc.toggle || desc.palette.length) {
    const wardrobe = section('wardrobe', '衣橱')
    for (const slot of desc.garmentSlots) {
      const options = row('look-slot', slot.label)
      options.append(el('span', slot.label))
      const missing = el('p', undefined, 'companion-note')
      for (const item of slot.options) {
        const pick = button(item.label, () => {
          change({ garments: { ...draft.look.garments, [slot.id]: item.id } })
          if ((slot.id === 'outerwear' || slot.id === 'cut') && context.frame() === 'face')
            frameAt('full', context.angle())
        })
        pick.id = 'garment-' + item.id
        pick.dataset.slot = slot.id
        pick.dataset.garment = item.id
        options.append(pick)
        sync.push((look) => {
          const value = look.garments?.[slot.id] ?? slot.default
          pick.setAttribute('aria-pressed', String(value === item.id))
          missing.textContent = slot.options.some((opt) => opt.id === value)
            ? ''
            : slot.label + '“' + value + '”暂不可用，已保留原引用并显示默认款。'
        })
      }
      wardrobe.append(options, missing)
    }
    if (desc.palette.length) {
      const outfits = row('companion-outfits', '外套配色')
      for (const item of desc.palette) {
        const b = button(item.label, () => change({ outfit: item.value }))
        b.id = 'companion-outfit-' + item.id
        b.dataset.outfit = item.id
        sync.push((_, style) => b.setAttribute('aria-pressed', String(style.outfit === item.value)))
        outfits.append(b)
      }
      wardrobe.append(outfits)
    }
    const toggle = desc.toggle
    if (toggle) {
      const state = el('span')
      const b = button(toggle.label, () =>
        change({ [toggle.id]: b.getAttribute('aria-pressed') !== 'true' }),
      )
      b.id = 'companion-' + toggle.id
      b.className = 'companion-pistol'
      b.append(state)
      sync.push((_, style) => {
        b.setAttribute('aria-pressed', String(!!style[toggle.id]))
        state.textContent = style[toggle.id] ? '已显示' : '已隐藏'
      })
      wardrobe.append(b)
    }
  }
  if (desc.colors.length || desc.presets.length) {
    const colors = section('colors', '配色')
    const presets = row('companion-presets', '整套预设')
    for (const item of desc.presets.filter((item) => !item.value.morphs)) {
      const b = button(item.label, () => {
        const next = { ...draft.look }
        for (const c of desc.colors) delete next[c.id]
        delete next.outfit
        delete next.profileId
        draft.change({ ...next, ...item.value })
        update()
      })
      b.id = 'companion-preset-' + item.id
      b.dataset.preset = item.id
      sync.push((look) => b.setAttribute('aria-pressed', String(look.preset === item.id)))
      if (item.sample) b.style.setProperty('--sample', item.sample)
      presets.append(b)
    }
    if (presets.childElementCount) colors.append(presets)
    const hint = el('p', undefined, 'companion-note')
    for (const { id, label, options } of desc.colors) {
      const group = row('companion-colors', label)
      const picker = el('input')
      picker.type = 'color'
      picker.id = 'look-color-' + id
      picker.setAttribute('aria-label', '试选' + label)
      picker.oninput = () => change({ [id]: picker.value })
      const caption = el('label', label)
      caption.htmlFor = picker.id
      group.append(caption)
      for (const { id: hex, label: name } of options) {
        const swatch = button('', () => change({ [id]: hex }))
        swatch.title = name + ' ' + hex
        swatch.setAttribute('aria-label', label + ' ' + name)
        swatch.id = 'companion-' + id + '-' + hex.slice(1)
        swatch.dataset[id] = hex
        swatch.style.setProperty('--sample', hex)
        swatch.append(icon(Check, 15))
        sync.push((_, style) =>
          swatch.setAttribute('aria-pressed', String(hex === style[id]?.toLowerCase())),
        )
        group.append(swatch)
      }
      // Keep the classic paste-a-code shortcut. Inside a trial even a full
      // hex code belongs to the draft; swatches and pickers always preview.
      const input = el('input')
      input.id = 'companion-' + id
      input.autocomplete = 'off'
      input.spellcheck = false
      input.maxLength = 7
      input.setAttribute('aria-label', label + '十六进制色号')
      input.setAttribute('aria-describedby', 'look-hex-help')
      const valid = () => /^#[0-9a-f]{6}$/i.test(input.value)
      input.oninput = () => {
        if (!input.isConnected || !valid()) return
        const quick = draft.phase === 'idle'
        const value = input.value.toLowerCase()
        if (value === picker.value) return
        change({ [id]: value })
        if (quick) commit()
      }
      input.onchange = () => {
        if (input.isConnected && !valid()) {
          input.value = picker.value
          hint.textContent = '请填写 # 加六位十六进制色号。'
        }
      }
      input.onkeydown = (e) => {
        if (e.key === 'Enter') input.blur()
      }
      sync.push((_, style) => {
        picker.value = input.value = style[id]?.toLowerCase() ?? options[0].id
      })
      group.append(picker, input)
      colors.append(group)
    }
    hint.id = 'look-hex-help'
    sync.push(() => {
      hint.textContent =
        draft.phase === 'idle'
          ? '点色块试穿。直接输入完整色号会立即应用，可撤销。'
          : '色号随当前试穿一起确认。'
    })
    colors.append(hint)
  }
  const profiles = section('profiles', '本机造型', '造型')
  const name = el('input')
  name.id = 'look-name'
  name.placeholder = '为造型取名'
  name.setAttribute('aria-label', '造型名称')
  name.maxLength = 40
  const save = button('保存造型', () => {
    try {
      const item = store.save(name.value, draft.look)
      name.value = ''
      draft.change(item.look)
      note.textContent = store.warning || '已保存“' + item.name + '”。确认应用后穿上。'
      listLooks()
      update()
    } catch (e) {
      note.textContent = message(e)
    }
  })
  save.id = 'look-save'
  name.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) save.click()
  }
  const form = el('div', undefined, 'look-form')
  form.append(name, save)
  const list = el('div', undefined, 'look-list')
  const defaults = button(
    '试穿默认造型',
    () => {
      draft.change({})
      update()
    },
    RotateCcw,
  )
  defaults.id = 'look-default'
  profiles.append(form, note, list, defaults)
  function listLooks() {
    list.replaceChildren()
    for (const item of store.items) {
      const line = el('div', undefined, 'look-saved')
      const id = item.look.profileId
      const use = button(item.name, () => {
        draft.change(item.look)
        update()
      })
      use.dataset.look = id
      use.title = item.name
      const remove = button(
        '',
        () => {
          if (!window.confirm('从本机删除造型“' + item.name + '”？')) return
          try {
            store.remove(id)
            note.textContent = '已从本机移除“' + item.name + '”，当前穿着不变。'
            listLooks()
            update()
          } catch (e) {
            note.textContent = message(e)
          }
        },
        Trash2,
      )
      remove.setAttribute('aria-label', '删除造型 ' + item.name)
      remove.dataset.deleteLook = id
      line.append(use, remove)
      list.append(line)
    }
  }
  listLooks()
  sync.push((look) => {
    for (const b of list.querySelectorAll<HTMLButtonElement>('[data-look]'))
      b.setAttribute('aria-pressed', String(b.dataset.look === look.profileId))
  })
  const models = section('actors', '伴侣形象', '形象')
  panel.append(nav, body, tools)
  update()
  return { models, body, indicate }
}
