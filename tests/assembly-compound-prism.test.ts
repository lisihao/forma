import assert from 'node:assert/strict'
import test from 'node:test'
import { assemblySchema, compileAssembly } from '../src/composer/assembly'

test('a triangular prism compiles like any parameterized and hinged component', () => {
  const input = assemblySchema.parse({
    scale: 1,
    values: {},
    design: {
      parameters: [{ key: 'rise', label: 'Rise', min: 1, max: 3, step: 1, unit: 'm', initial: 2 }],
      components: [{ id: 'triangle', title: 'Triangle', parameters: ['rise'] }],
      steps: [
        {
          id: 'build',
          title: 'Build',
          pieces: [
            {
              component: 'triangle',
              shape: 'prism',
              size: [4, 'rise', 0.2],
              at: [0, 2, 0],
              rotate: [0, 90, 0],
              pivot: [-2, 0, 0],
              finish: 'stone',
              repeat: 2,
              offset: [0, 0, 3],
            },
          ],
        },
      ],
    },
  })
  const pieces = compileAssembly(input).steps[0].pieces
  assert.equal(pieces.length, 2)
  assert.deepEqual(
    pieces.map((p) => p.shape),
    ['prism', 'prism'],
  )
  assert.deepEqual(pieces[0].size, [4, 2, 0.2])
  assert.ok(Math.abs(pieces[0].at[0] + 2) < 1e-12)
  assert.ok(Math.abs(pieces[0].at[2] + 2) < 1e-12)
  assert.ok(Math.abs(pieces[1].at[2] - 1) < 1e-12)
  const revised = compileAssembly({ ...input, values: { rise: 3 } }).steps[0].pieces
  assert.equal(revised[0].size[1], 3)
  assert.deepEqual(revised[0].rotate, [0, 90, 0])
})
