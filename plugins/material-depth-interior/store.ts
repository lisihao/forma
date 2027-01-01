import { assets } from '../../src/assets-hub/store'
import { embeddedInterior } from '../../src/composer/world-resources'
import { siteResource } from '../../src/site-url'
import { interiorUri } from '../../src/composer/assembly'
import { publicRooms, protocol, rememberRoom } from './catalog'
import { digest, openRoom, type Metadata } from './archive'
import { publicChecksums } from './public-checksums'

export type RoomRecord = { meta: Metadata; bytes: Uint8Array; sha256: string }
const live = new Map<string, RoomRecord>()
const assetId = (uri: string) =>
  'asset://local/interior-' + interiorUri.parse(uri).slice(protocol.length) + '@1'
const store = () => assets.provider('asset://local/room@1')
async function db<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const get = indexedDB.open('forma.interior.v1', 1)
    get.onupgradeneeded = () => get.result.createObjectStore('packs')
    get.onerror = () => reject(get.error)
    get.onsuccess = () => {
      const connection = get.result
      const tx = connection.transaction('packs', mode)
      const r = op(tx.objectStore('packs'))
      tx.oncomplete = () => {
        connection.close()
        resolve(r.result)
      }
      tx.onabort = () => {
        connection.close()
        reject(tx.error)
      }
    }
  })
}
export async function hydrateRooms() {
  const files = document.getElementById('forma-world-resources')?.textContent
  if (files) {
    for (const uri of Object.keys(JSON.parse(files) ?? {})) {
      if (!interiorUri.safeParse(uri).success) continue
      const bytes = await embeddedInterior(uri)
      if (!bytes) continue
      const { meta } = await openRoom(bytes, uri)
      rememberRoom({ uri, title: meta.title, tags: meta.tags })
    }
  }
  try {
    for (const e of await store().search(''))
      if (e.interior) rememberRoom({ uri: e.interior.packUri, title: e.title.zh, tags: e.tags })
  } catch {
    /* private browsing may only have the current session */
  }
}
export async function registerRoom(record: RoomRecord) {
  const { bytes, meta, sha256 } = record
  if (publicRooms.some((x) => x.uri === meta.uri)) throw Error('不能覆盖公共样板，请换一个名称。')
  if ((await digest(bytes)) !== sha256) throw Error('内景包摘要错误')
  const decoded = await openRoom(bytes, meta.uri)
  if (JSON.stringify(decoded.meta) !== JSON.stringify(meta)) throw Error('目录不符')
  const id = assetId(meta.uri)
  const present =
    live.get(meta.uri)?.sha256 ??
    (
      await store()
        .resolve(id)
        .catch(() => undefined)
    )?.interior?.sha256
  if (present && present !== sha256) throw Error('资产已存在，请为新烘焙使用新版本。')
  let persisted = false
  try {
    await db('readwrite', (s) => s.put(bytes, sha256))
    await store().register!({
      uri: id,
      type: 'material',
      extension: 'material-depth-interior',
      title: { zh: meta.title, en: meta.title },
      tags: meta.tags,
      description: { zh: '烘焙自可编辑的室内装配', en: 'Baked room from an editable assembly' },
      license: 'private',
      attribution: 'Forma',
      capabilities: { states: [], actions: ['attach'], click: '查看室内' },
      interior: {
        packUri: meta.uri,
        sha256,
        quality: meta.quality,
        windowAspect: meta.windowAspect,
        sourceWorldIrDigest: meta.sourceWorldIrDigest,
      },
    })
    persisted = true
  } catch (e) {
    if (!(e instanceof DOMException)) throw e
  }
  live.set(meta.uri, record)
  rememberRoom({ uri: meta.uri, title: meta.title, tags: meta.tags })
  return persisted
}
export async function readPack(uri: string): Promise<Uint8Array> {
  const key = interiorUri.parse(uri).slice(protocol.length)
  const inline = await embeddedInterior(uri)
  if (inline) return inline
  const current = live.get(uri)
  if (current) return current.bytes
  let expected: string | undefined, bytes: Uint8Array | undefined
  if (publicRooms.some((r) => r.uri === uri)) {
    if (location.protocol === 'file:' || document.getElementById('portable'))
      throw Error('此文件没有包含所选样板，请先导入内景包。')
    expected = publicChecksums[key]
    const response = await fetch(siteResource('/plugins/material-depth-interior/' + key + '.fdi'), {
      redirect: 'error',
      credentials: 'omit',
    })
    if (!response.ok) throw Error('未找到内景包')
    bytes = new Uint8Array(await response.arrayBuffer())
  } else {
    const entry = await store().resolve(assetId(uri))
    expected = entry?.interior?.sha256
    if (expected) bytes = await db('readonly', (s) => s.get(expected!))
  }
  if (!expected || !bytes || (await digest(bytes)) !== expected) throw Error('找不到已校验的窗景包。')
  return bytes
}
export async function importRoom(bytes: Uint8Array) {
  const header = new DataView(bytes.buffer, bytes.byteOffset).getUint32(4, true)
  if (header > 8184) throw Error('内景包无效')
  const uri = interiorUri.parse(JSON.parse(new TextDecoder().decode(bytes.slice(8, 8 + header))).uri)
  const { meta } = await openRoom(bytes, uri)
  return { record: { meta, bytes, sha256: await digest(bytes) }, uri }
}
