/** HTTPS is required for the production GLB and Basis integrity checks on a LAN.
 * No trust-store changes. The server never serves certificates or keys. */
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { isIPv4 } from 'node:net'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, sep } from 'node:path'

function outsideSite(path) {
  const file = realpathSync(path)
  for (const root of ['public', 'dist']) {
    const rel = relative(realpathSync(root), file)
    if (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel))
      throw Error('证书、私钥和临时目录必须在 public/ 和 dist/ 之外')
  }
  return file
}

export function probeTls(ip, certFile, keyFile) {
  if (!isIPv4(ip)) throw Error('需要本机 IPv4 地址')
  if (certFile || keyFile) {
    if (!certFile || !keyFile) throw Error('请同时指定 FORMA_PROBE_CERT 和 FORMA_PROBE_KEY')
    const cert = readFileSync(outsideSite(certFile))
    const leaf = new X509Certificate(cert)
    if (!leaf.checkIP(ip)) throw Error('服务器证书的 IP 地址与所选网卡不符')
    if (Date.now() < Date.parse(leaf.validFrom) || Date.now() > Date.parse(leaf.validTo))
      throw Error('服务器证书不在有效期内')
    return { tls: { cert, key: readFileSync(outsideSite(keyFile)) } }
  }

  // Use a private scratch directory. Destroy the one-use signing key and
  // remove both private key files before listening. Only the public test root
  // survives, for a device owner who is authorised to trust it for this test.
  const work = mkdtempSync(join(outsideSite(tmpdir()), 'forma-probe-tls-'))
  const openssl = (...args) =>
    execFileSync('openssl', args, { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    writeFileSync(
      join(work, 'local.cnf'),
      `[req]
prompt = no
distinguished_name = name
[name]
CN = Forma temporary mobile test
[root]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign
subjectKeyIdentifier = hash
[site]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = IP:${ip}
authorityKeyIdentifier = keyid
`,
    )
    const request = ['req', '-config', 'local.cnf', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256']
    openssl(
      ...request,
      '-x509',
      '-days',
      '1',
      '-extensions',
      'root',
      '-keyout',
      'root.key',
      '-out',
      'root.pem',
    )
    openssl(...request, '-subj', '/CN=' + ip, '-keyout', 'site.key', '-out', 'site.csr')
    const cert = openssl(
      'x509',
      '-req',
      '-in',
      'site.csr',
      '-CA',
      'root.pem',
      '-CAkey',
      'root.key',
      '-CAcreateserial',
      '-days',
      '1',
      '-sha256',
      '-extfile',
      'local.cnf',
      '-extensions',
      'site',
    )
    const key = readFileSync(join(work, 'site.key'))
    const root = new X509Certificate(readFileSync(join(work, 'root.pem')))
    return { tls: { cert, key }, root }
  } catch (e) {
    if (e.code === 'ENOENT')
      throw Error('需要 OpenSSL，或通过 FORMA_PROBE_CERT 和 FORMA_PROBE_KEY 提供测试服务器证书及私钥')
    throw e
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

export function showTestRoot(root) {
  const dir = mkdtempSync(join(outsideSite(tmpdir()), 'forma-probe-public-'))
  const file = join(dir, 'Forma-Temporary.cer')
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(file, root.raw)
  console.log(
    '临时测试根证书（仅含公钥，有效期一天） ' +
      file +
      '\nSHA-256 ' +
      root.fingerprint256 +
      '\n仅限获准的测试设备。请核对指纹，按设备管理流程建立信任。测试后移除临时信任。' +
      '\n如有证书警告请停止，改用手机已信任的测试服务器证书。详见 docs/habitat/q5-readiness.md。',
  )
}
