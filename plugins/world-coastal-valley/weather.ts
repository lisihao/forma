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
  Object.assign(sun.shadow.camera, { near: 0.1, far: 86, left: -22, right: 22, top: 16, bottom: -16 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.setScalar(mobile ? 1024 : 2048)
  sun.shadow.bias = -0.00012
  sun.shadow.normalBias = 0.012
  sun.shadow.radius = 2.6
  sun.target.position.set(4, 0, 0)
  const tint = new THREE.Color()
  const reduced =
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let solar = solarTime(settings.minutes)
  let front: number | undefined
  let previous: number | undefined
  let flashAge = Infinity
  const update = () => {
    const { day, gold, direction } = solar
    const storm = settings.lightning ? 1 : (front ?? 0)
    const flash = uFlash()
    u.uSun.value.copy(direction)
    u.uGold.value = gold
    u.uDay.value = day
    u.uStorm.value = storm
    u.uFlash.value = flash
    u.uMist.value
      .setHex(0x35465f)
      .lerp(tint.setHex(0x8faebe), day)
      .lerp(tint.setHex(0xc5c0b9), gold * 0.19)
      .lerp(tint.setHex(0x4b5c71), storm * 0.86)
      .multiplyScalar(1 + flash * 0.63)
    sky.copy(u.uMist.value)
    fog.color.copy(sky)
    fog.near = 7
    fog.far = 93 - storm * 24
    sun.position.copy(sun.target.position).addScaledVector(direction, 39)
    sun.color.setHex(0xfff1d7).lerp(tint.setHex(0xffcf91), gold)
    sun.intensity = day * (3.2 + gold * 1.94) * (1 - 0.94 * storm)
    hemi.color.setHex(0xc9dfeb).lerp(tint.setHex(0xb1c2dc), storm)
    hemi.groundColor.setHex(0x8d9495)
    hemi.intensity = (0.19 + day * 1.32) * (1 - 0.55 * storm) + 1.98 * flash
    fill.color.setHex(0xc0d9e1)
    fill.intensity = 0.08 + 0.27 * day + 0.64 * flash
    lamp.intensity = 0
    ctx.atmosphere?.(day * (1 - 0.84 * storm), 0)
  }
  const uFlash = () => lightningPulse(flashAge) * (settings.lightning ? 1 : (front ?? 0))
  update()
  return {
    sync(value: number) {
      const next = THREE.MathUtils.clamp(1 - value, 0, 1)
      if (!settings.lightning && !reduced && front !== undefined && front < 0.88 && next >= 0.88)
        flashAge = 0
      if (next === 0 && !settings.lightning) flashAge = Infinity
      front = next
      update()
    },
    control(next?: Partial<OutdoorSettings>) {
      if (next) {
        if (
          next.minutes !== undefined &&
          Number.isInteger(next.minutes) &&
          next.minutes >= 0 &&
          next.minutes < 1440
        ) {
          settings.minutes = next.minutes
          solar = solarTime(next.minutes)
        }
        if (typeof next.breeze === 'boolean') settings.breeze = next.breeze
        if (typeof next.lightning === 'boolean') {
          settings.lightning = next.lightning
          flashAge = settings.lightning ? 0 : Infinity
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
      if ((settings.lightning || (settings.breeze && front === 1 && !reduced)) && flashAge >= 5.3)
        flashAge = 0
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
