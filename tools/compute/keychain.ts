import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { secret } from './transport'
import type { ModelEntry, Vendor } from '../../src/compute/contract'

export const defaultHome = join(homedir(), '.config/forma/compute')
const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const identity = (entry: ModelEntry) => hash(JSON.stringify([entry.base, entry.model]))

// Limit the keychain namespace to this configuration directory. A disposable
// workbench (including the Chrome test) cannot read or clear a regular profile.
export class KeyStore {
  readonly mode: 'keychain' | 'memory'
  readonly #service: string
  constructor(dir: string) {
    this.mode =
      process.platform === 'darwin' && !process.env.CI && !process.env.GITHUB_ACTIONS
        ? 'keychain'
        : 'memory'
    this.#service =
      'forma.compute.api-key' +
      (resolve(dir) === defaultHome ? '' : '.' + hash(resolve(dir)).slice(0, 24))
  }
  #security(args: string[], input?: string) {
    const result = spawnSync('/usr/bin/security', args, {
      input,
      encoding: 'utf8',
      timeout: 5000,
      killSignal: 'SIGKILL',
      maxBuffer: 16384,
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    if (!input && result.status === 44) return undefined // errSecItemNotFound
    if (result.status !== 0) throw Error('无法访问系统钥匙串，请先解锁并重试。')
    return result.stdout.trim()
  }
  #read(id: Vendor) {
    return this.#security(['find-generic-password', '-s', this.#service, '-a', id, '-w'])
  }
  restore(id: Vendor, entry: ModelEntry) {
    if (this.mode === 'memory' || !entry.enabled) return
    const value = this.#read(id)
    if (!value) return
    try {
      const stored = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
      if (stored.scope === identity(entry)) return secret.parse(stored.key)
    } catch {
      throw Error('钥匙串记录不可用，请重新配置密钥。')
    }
  }
  save(id: Vendor, entry: ModelEntry, key: string) {
    if (this.mode === 'memory') return
    const value = Buffer.from(
      JSON.stringify({ scope: identity(entry), key: secret.parse(key) }),
    ).toString('base64url')
    // security -i parses commands from stdin. Only fixed identifiers, vendor
    // enums and base64url appear here. No key in argv, shell, env or disk.
    this.#security(
      ['-i'],
      'add-generic-password -U -s ' + this.#service + ' -a ' + id + ' -w ' + value + '\n',
    )
    if (this.#read(id) !== value) throw Error('钥匙串写入未成功，请解锁后重试。')
  }
  remove(id: Vendor) {
    if (this.mode === 'keychain')
      this.#security(['delete-generic-password', '-s', this.#service, '-a', id])
  }
}
