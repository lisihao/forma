import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { addSky, solarTime } from '../plugins/world-coastal-valley/sky'
import { coastalUniforms } from '../plugins/world-coastal-valley/uniforms'

test('solar clock wraps and reproduces the evening view and blue hour', () => {
  const sunset = solarTime(19 * 60 + 32)
  assert.ok(Math.abs(sunset.elevation - 15) < 0.3)
  assert.ok(sunset.direction.distanceTo(new THREE.Vector3(-0.694, 0.326, -1).normalize()) < 0.01)
  assert.ok(sunset.gold > 0.9)
  assert.ok(solarTime(20 * 60 + 15).elevation < 0)
  assert.ok(solarTime(20 * 60 + 15).day > 0 && solarTime(20 * 60 + 15).day < 0.5)
  assert.ok(solarTime(0).day === 0)
  assert.ok(solarTime(12 * 60).day === 1)
  assert.deepEqual(solarTime(-1).direction.toArray(), solarTime(1439).direction.toArray())
  for (let minute = 0; minute < 1440; minute++) {
    const s = solarTime(minute)
    assert.ok(s.day >= 0 && s.day <= 1 && s.gold >= 0 && s.gold <= 1)
    assert.ok(Math.abs(s.direction.length() - 1) < 1e-12)
  }
})

test('sky leases its own 3D texture, shares uniforms and makes mobile and desktop meshes in Node', () => {
  const uniforms = coastalUniforms()
  for (const mobile of [false, true]) {
    const meshes: THREE.Mesh[] = []
    const lease = addSky(
      (geometry, material, name) => {
        const mesh = new THREE.Mesh(geometry, material)
        mesh.name = name
        meshes.push(mesh)
        return mesh
      },
      uniforms,
      mobile,
      -1.6,
      () => -3,
    )
    assert.deepEqual(
      meshes.map((m) => m.name),
      ['coastal-sky', 'sunlit-ripples'],
    )
    const sky = meshes[0]!.material as THREE.ShaderMaterial
    const water = meshes[1]!.material as THREE.ShaderMaterial
    assert.equal(sky.uniforms.uStorm, uniforms.uStorm)
    assert.equal(water.uniforms.uSun, uniforms.uSun)
    assert.ok(lease.cloudMaterial.fragmentShader.includes(`i<${mobile ? 8 : 18}`))
    assert.ok(lease.cloudMaterial.uniforms.uCloudNoise!.value instanceof THREE.Data3DTexture)
    let disposed = false
    lease.cloudMaterial.uniforms.uCloudNoise!.value.addEventListener('dispose', () => {
      disposed = true
    })
    lease.dispose()
    assert.equal(disposed, true)
    meshes.forEach((m) => {
      m.geometry.dispose()
      ;(m.material as THREE.Material).dispose()
    })
  }
})
