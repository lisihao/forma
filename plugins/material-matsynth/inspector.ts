import { readWorldResource } from '../../src/composer/world-resources'
import { sourcePath } from './kernel'
import type { MaterialLibrary } from './library'

export function inspect(
  root: HTMLElement,
  signal: AbortSignal,
  library: MaterialLibrary,
  detail: () => void,
) {
  const controls = document.createElement('div')
  controls.className = 'matsynth-options'
  controls.innerHTML = `
    <label>种子 <input type="number" data-matsynth="seed" step="1" required aria-label="材质种子"></label>
    <button type="button" data-matsynth="next" title="生成另一组种子">换一组</button>
    <label>清晰度 <select data-matsynth="size" aria-label="材质清晰度">
      <option value="512">标准 512²</option>
      <option value="1024">特写 1024²</option>
    </select></label>
    <output role="status"></output>
    <button type="button" data-matsynth="detail">桌面特写</button>
    <button type="button" data-matsynth="retry" hidden>重新合成</button>
    <button type="button" data-matsynth="source" title="下载本版本的 MPL-2.0 源码和许可证">MPL 源码</button>
  `
  const seed = controls.querySelector('input')!
  const size = controls.querySelector('select')!
  const status = controls.querySelector('output')!
  const retry = controls.querySelector<HTMLButtonElement>('[data-matsynth=retry]')!
  const source = controls.querySelector<HTMLButtonElement>('[data-matsynth=source]')!
  function update() {
    if (signal.aborted) return
    if (!Number.isSafeInteger(seed.valueAsNumber)) {
      seed.setCustomValidity('请输入安全范围内的整数')
      seed.reportValidity()
      return
    }
    seed.setCustomValidity('')
    library.configure({ seed: seed.valueAsNumber, size: Number(size.value) })
  }
  seed.oninput = () => seed.setCustomValidity('')
  seed.onchange = size.onchange = retry.onclick = update
  controls.querySelector<HTMLButtonElement>('[data-matsynth=next]')!.onclick = () => {
    const next = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000
    seed.value = String(next === library.diagnostics().seed ? (next + 1) % 1_000_000 : next)
    update()
  }
  controls.querySelector<HTMLButtonElement>('[data-matsynth=detail]')!.onclick = detail
  source.onclick = async () => {
    try {
      const bytes = new Uint8Array(await readWorldResource(sourcePath))
      if (signal.aborted) return
      const link = document.createElement('a')
      link.download = 'Matsynth-MPL-2.0.zip'
      link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch (error) {
      if (!signal.aborted) status.textContent = '源码读取失败，' + String(error)
    }
  }
  root.append(controls)
  const unwatch = library.watch(() => {
    const snapshot = library.diagnostics()
    if (document.activeElement !== seed) seed.value = String(snapshot.seed)
    size.value = String(snapshot.size)
    retry.hidden = snapshot.phase !== 'error'
    status.dataset.phase = snapshot.phase
    status.textContent =
      snapshot.phase === 'loading'
        ? '正在本机合成…'
        : snapshot.phase === 'error'
          ? '已还原基础材质。' + snapshot.error
          : snapshot.phase === 'ready'
            ? '程序 PBR 已应用，' + snapshot.materials.length + ' 种材质'
            : snapshot.phase === 'disabled'
              ? '已还原基础材质'
              : '进入暖灯工坊或添加材质样板后合成'
  })
  return {
    dispose() {
      unwatch()
      controls.remove()
    },
  }
}
