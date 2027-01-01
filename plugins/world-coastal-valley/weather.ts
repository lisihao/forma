import * as THREE from 'three'
import type { OutdoorSettings, WorldContext } from '../../src/plugins/types'
import { solarTime } from './sky'
import type { CoastalUniforms } from './uniforms'

export const goldenMinute = 19 * 60 + 32
export function lightningPulse(age: number) {
  const pulse = (start: number, fall: number) => (age < start ? 0 : Math.exp(-(age - start) / fall))
  return age < 0 || age > 1.2
    ? 0
    : Math.min(1, pulse(0, 0.104) + 0.88 * pulse(0.19, 0.155) + 0.25 * pulse(0.52, 0.086))
}

/** RoomState owns the reversible weather blend. Only an explicit preview or
 * breeze can run indefinitely. The first storm front gets one finite discharge. */
export function outdoorWeather(ctx: WorldContext, u: CoastalUniforms, mobile: boolean) {
  const settings: OutdoorSettings = { minutes: goldenMinute, breeze: false, lightning: false }
  const { sun, hemi, fill, lamp, sky, fog } = ctx.lighting
  function fitShadows(close: boolean) {
    const x = close ? 2.6 : 22,
      y = close ? 2.2 : 16
    Object.assign(sun.shadow.camera, { near: 0.1, far: 86, left: -x, right: x, top: y, bottom: -y })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.bias = close ? -0.000024 : -0.00012
    sun.shadow.normalBias = close ? 0.0014 : 0.012
    sun.shadow.radius = close ? 1.6 : 2.6
    if (close) sun.target.position.set(ctx.desk.x, ctx.desk.top, ctx.desk.z)
    else sun.target.position.set(4, 0, 0)
  }
  sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048)
  fitShadows(false)
  const tint = new THREE.Color()
  const reduced =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let solar = solarTime(settings.minutes)
  let front = 0
  let lastPresented: number | undefined
  let previous: number | undefined
  let flashAge = Infinity
  const update = () => {
    const { day, gold, direction } = solar
    const storm = settings.lightning ? 1 : front
    const flash = uFlash()
    u.uSun.value.copy(direction)
    u.uGold.value = gold
    const amber = (settings.haze ?? 0) * gold * day * (1 - storm)
    u.uHaze.value = amber
    u.uDay.value = day
    u.uStorm.value = storm
    u.uFlash.value = flash
    u.uMist.value
      .setHex(0x35465f)
      .lerp(tint.setHex(0x8faebe), day)
      .lerp(tint.setHex(0xc5c0b9), gold * 0.19)
      .lerp(tint.setHex(0x4b5c71), storm * 0.86)
      .multiplyScalar(1 + flash * 0.63)
      .lerp(tint.setHex(0xfab184), amber * 0.68)
    sky.copy(u.uMist.value)
    fog.color.copy(sky)
    fog.near = 10
    fog.far = 114 - storm * 44
    sun.position.copy(sun.target.position).addScaledVector(direction, 39)
    sun.color.setHex(0xfff1d7).lerp(tint.setHex(0xffcf91), gold)
    sun.intensity = day * (3.2 + gold * 1.94) * (1 - 0.94 * storm)
    hemi.color.setHex(0xc9dfeb).lerp(tint.setHex(0xb1c2dc), storm)
    hemi.groundColor.setHex(0x8d9495)
    hemi.intensity = (0.19 + day * 1.32) * (1 - 0.55 * storm) + 1.98 * flash
    fill.color.setHex(0xc0d9e1)
    fill.intensity = 0.08 + 0.39 * day + 0.64 * flash
    sun.color.lerp(tint.setHex(0xffad65), amber)
    hemi.color.lerp(tint.setHex(0xffd4bf), amber * 0.52)
    hemi.intensity *= 1 - amber * 0.18
    fill.color.lerp(tint.setHex(0xffded2), amber)
    lamp.intensity = 0
    ctx.atmosphere?.(day * (1 - 0.84 * storm), 0)
  }
  const uFlash = () => lightningPulse(flashAge) * (settings.lightning ? 1 : front)
  update()
  return {
    sync(value: number) {
      const next = THREE.MathUtils.clamp(1 - value, 0, 1)
      front = next
      if (front === 0 && !settings.lightning) flashAge = Infinity
      update()
    },
    control(next?: Partial<OutdoorSettings>) {
      if (next) {
        if (typeof next.deskShadows === 'boolean' && !!settings.deskShadows !== next.deskShadows) {
          settings.deskShadows = next.deskShadows
          fitShadows(next.deskShadows)
        }
        if (
          next.minutes !== undefined &&
          Number.isInteger(next.minutes) &&
          next.minutes >= 0 &&
          next.minutes < 1440
        ) {
          settings.minutes = next.minutes
          solar = solarTime(next.minutes)
        }
        if (next.haze !== undefined && Number.isFinite(next.haze))
          settings.haze = THREE.MathUtils.clamp(next.haze, 0, 1)
        if (typeof next.breeze === 'boolean') settings.breeze = next.breeze
        if (typeof next.lightning === 'boolean') {
          settings.lightning = next.lightning
          flashAge = settings.lightning ? 0 : Infinity
          u.uStrike.value = 0
        }
        previous = undefined
        update()
        ctx.request()
      }
      return { ...settings }
    },
    step(now: number) {
      const dt = previous === undefined ? 0 : THREE.MathUtils.clamp((now - previous) * 0.001, 0, 0.1)
      const wind = settings.breeze || settings.lightning
      if (wind || flashAge <= 1.2) u.uTime.value += dt
      flashAge += dt
      // A pane switch only rebinds uniforms. Trigger a discharge on a real
      // presentation of an incoming front, never between two comparison panes.
      if (
        !settings.lightning &&
        !reduced &&
        lastPresented !== undefined &&
        lastPresented < 0.88 &&
        front >= 0.88
      ) {
        flashAge = 0
        u.uStrike.value = 0
      }
      lastPresented = front
      const delay = 5.3 + 1.6 * Math.sin(u.uStrike.value * 13.8)
      if ((settings.lightning || (settings.breeze && front === 1 && !reduced)) && flashAge >= delay) {
        flashAge = 0
        u.uStrike.value++
      }
      const more = wind || flashAge <= 1.2
      previous = more ? now : undefined
      update()
      return more
    },
    read: () => ({
      ...settings,
      elevation: solar.elevation,
      storm: u.uStorm.value,
      flash: u.uFlash.value,
      seconds: u.uTime.value,
    }),
  }
}
