/** Inspect untrusted data before a parser can invoke accessors or discard keys. */
export function assertPlainData(value: unknown): void {
  const active = new WeakSet<object>()
  let count = 0
  function visit(input: unknown, depth: number): void {
    if (
      input === null ||
      input === undefined ||
      typeof input === 'string' ||
      typeof input === 'boolean'
    )
      return
    if (typeof input === 'number' && Number.isFinite(input)) return
    if (typeof input !== 'object' || depth > 128 || ++count > 1_000_000)
      throw Error('输入必须是有限的纯数据')
    const object = input as object
    const array = Array.isArray(object)
    const prototype = Object.getPrototypeOf(object)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null)
      throw Error('输入不能包含污染的原型')
    if (active.has(object)) throw Error('输入不能包含循环引用')
    active.add(object)
    const keys = Reflect.ownKeys(object)
    let arrayEntries = 0
    for (const key of keys) {
      if (
        typeof key !== 'string' ||
        key === '__proto__' ||
        key === 'prototype' ||
        key === 'constructor'
      )
        throw Error('输入包含不允许的键')
      const descriptor = Object.getOwnPropertyDescriptor(object, key)!
      if (!('value' in descriptor)) throw Error('输入不能包含访问器')
      if (array && key === 'length') continue
      if (!descriptor.enumerable) throw Error('输入不能包含隐藏字段')
      if (array) {
        const index = Number(key)
        if (
          !Number.isSafeInteger(index) ||
          index < 0 ||
          String(index) !== key ||
          index >= (object as unknown[]).length
        )
          throw Error('数组包含额外字段')
        arrayEntries++
      }
      visit(descriptor.value, depth + 1)
    }
    if (array && arrayEntries !== (object as unknown[]).length) throw Error('数组不能包含空洞')
    active.delete(object)
  }
  visit(value, 0)
}
