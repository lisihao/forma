import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { inspectSpz, parseSplatRig } from '../plugins/actor-splat-gnm/protocol'

test('Python exporter produces SPZ and matching rig accepted by the actor', async (t) => {
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }
  const available = spawnSync('python3', ['-c', 'import numpy'], { env })
  if (available.status !== 0) {
    t.skip('Python numpy is not installed')
    return
  }
  const base = join(process.cwd(), '.local/q4c1-cuda')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, 'protocol-'))
  try {
    const python = `
import sys, numpy as np
sys.path.insert(0, 'tools/splat-companion')
from companion_export import export_companion
joints = np.zeros((55,3)); joints[15,1] = 1.5
weights = np.zeros((2,55)); weights[0,0] = 1; weights[1,21] = 1
export_companion(np.array([[0,-1,0],[0,1,0.1]]), np.ones((2,1))*.8,
 np.ones((2,3))*.01, np.tile([1,0,0,0],(2,1)), np.ones((2,1,3))*.5,
 True, weights, joints, {'author':'synthetic','license':'test'}, sys.argv[1])
`
    const result = spawnSync('python3', ['-c', python, dir], { env, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const bytes = new Uint8Array(readFileSync(join(dir, 'companion.spz')))
    const count = await inspectSpz(bytes)
    const rig = parseSplatRig(JSON.parse(readFileSync(join(dir, 'splat-rig.json'), 'utf8')), count)
    assert.equal(count, 2)
    assert.deepEqual(rig.bones.find((b) => b.name === 'rightHand')?.weights, [[1, 1, 1]])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Colab workshop is an executable notebook with the reviewed CLI, no outputs or saved uploads', () => {
  const notebook = JSON.parse(readFileSync('tools/splat-companion/colab-lhm-companion.ipynb', 'utf8'))
  assert.equal(notebook.nbformat, 4)
  const cells = notebook.cells.filter((c: { cell_type: string }) => c.cell_type === 'code')
  assert.ok(cells.length >= 3)
  const source = cells
    .map((c: { source: string[]; outputs: unknown[]; execution_count: number | null }) => {
      assert.equal(c.execution_count, null)
      assert.deepEqual(c.outputs, [])
      return c.source.join('')
    })
    .join('\n')
  for (const text of [
    'files.upload(',
    'nvidia-smi',
    'LHM',
    'local-cuda-companion.py',
    'files.download(',
    'companion.spz',
    'splat-rig.json',
  ])
    assert.ok(source.includes(text), text)
  assert.doesNotMatch(source, /hf_[A-Za-z0-9]{24,}/)
})
