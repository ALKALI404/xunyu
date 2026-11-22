// scripts/test-av011-sso.mjs —— AV-011 单测（一次性 token / 回环 / 120s 上限）
import test from 'node:test'
import assert from 'node:assert/strict'
import * as S from './lib/sso-token.mjs'

const SECRET = 'test-secret-123'

test('sign/verify：签出来的 token 能验过，且带出 uid/exp', () => {
  const now = 1_000_000
  const t = S.signToken(SECRET, 'u1-abc', now + 60000, 'n1', now)
  const r = S.verifyToken(SECRET, t, now)
  assert.equal(r.ok, true)
  assert.equal(r.uid, 'u1-abc')
  assert.equal(r.exp, now + 60000)
  assert.equal(r.nonce, 'n1')
})

test('exp 超过 120s 会被夹到 120s（不许签长命 token）', () => {
  const now = 1_000_000
  const t = S.signToken(SECRET, 'u1', now + 999_999, 'n2', now)
  const r = S.verifyToken(SECRET, t, now)
  assert.equal(r.exp, now + S.MAX_TTL_MS)
})

test('过期 → expired', () => {
  const now = 1_000_000
  const t = S.signToken(SECRET, 'u1', now + 1000, 'n3', now)
  assert.deepEqual(S.verifyToken(SECRET, t, now + 2000), { ok: false, error: 'expired' })
})

test('签名不对/被改过 → bad-token', () => {
  const now = 1_000_000
  const t = S.signToken(SECRET, 'u1', now + 60000, 'n4', now)
  assert.equal(S.verifyToken('别的 secret', t, now).ok, false)
  const tampered = t.replace(/\.\d+\./, '.999999.')
  assert.deepEqual(S.verifyToken(SECRET, tampered, now), { ok: false, error: 'bad-token' })
})

test('空/畸形 token → bad-token，不抛', () => {
  for (const t of ['', null, 'abc', 'a.b.c', 'a.b.c.d.e']) {
    assert.equal(S.verifyToken(SECRET, t, Date.now()).ok, false)
  }
})

test('一次性：同一 nonce 第二次取用失败', () => {
  const store = S.createNonceStore()
  store.keep('n5', 0)
  assert.equal(store.take('n5', 1), true)
  assert.equal(store.take('n5', 2), false)
})

test('nonce 清理：超过 5 分钟的记录被 prune 掉', () => {
  const store = S.createNonceStore(1000)
  store.keep('old', 0)
  store.keep('new', 900)
  assert.equal(store.prune(1200), 1)
  assert.equal(store.take('old', 1200), false)
  assert.equal(store.take('new', 1200), true)
})

test('isLoopback：127.0.0.1 / ::1 / ::ffff:127.0.0.1 算，其余不算', () => {
  for (const ip of ['127.0.0.1', '127.9.1.1', '::1', '::ffff:127.0.0.1', 'localhost']) {
    assert.equal(S.isLoopback(ip), true, ip)
  }
  for (const ip of ['10.0.0.5', '192.168.1.9', '8.8.8.8', '', null, '::2']) {
    assert.equal(S.isLoopback(ip), false, String(ip))
  }
})

test('mintUrl：拼出 /sso?t=<token> 且对 token 编码', () => {
  assert.equal(S.mintUrl('127.1.1.3', 9350, 'a+b/c='), 'http://127.1.1.3:9350/sso?t=a%2Bb%2Fc%3D')
})

test('verifyToken 反例：uid 里带点也能活（base64url 编码过）', () => {
  const now = 2_000_000
  const t = S.signToken(SECRET, 'u.1', now + 1000, 'n6', now)
  assert.equal(S.verifyToken(SECRET, t, now).uid, 'u.1')
})

test('signToken 反例：缺 secret/uid/nonce 一律返回 null', () => {
  assert.equal(S.signToken('', 'u1', Date.now(), 'n'), null)
  assert.equal(S.signToken(SECRET, '', Date.now(), 'n'), null)
  assert.equal(S.signToken(SECRET, 'u1', Date.now(), ''), null)
})

// —— 两个服务里的真实 handleSso：非回环一律 403（用假 socket，不需要第二台机器）——
function mockReq(remote, method = 'POST', p = '/sso/mint') {
  return { socket: { remoteAddress: remote }, method, headers: { host: '127.1.1.3:9350' }, url: p }
}
function mockRes() {
  const r = { status: 0, headers: {}, body: '' }
  r.writeHead = (c, h) => { r.status = c; Object.assign(r.headers, h || {}) }
  r.end = (b) => { r.body = b || '' }
  return r
}

const STUDY_AUTH = 'file:///E:/DeepFish/study/%E8%84%9A%E6%9C%AC/auth.mjs'
const INS_AUTH = 'file:///E:/DSH-WeChat/PengYan_Assistant/%E8%84%9A%E6%9C%AC/auth.mjs'

for (const [name, url] of [['学习区', STUDY_AUTH], ['保单助理', INS_AUTH]]) {
  test(`${name}：非回环调 /sso/mint → 403 loopback-only`, async () => {
    const m = await import(url)
    assert.equal(typeof m.handleSso, 'function', name + ' 没导出 handleSso')
    const res = mockRes()
    const handled = m.handleSso(mockReq('10.0.0.5'), res, new URL('/sso/mint', 'http://x'))
    assert.equal(handled, true)
    assert.equal(res.status, 403)
    assert.match(res.body, /loopback-only/)
  })

  test(`${name}：回环调 /sso/mint → 200 且 url 带 /sso?t=`, async () => {
    const m = await import(url)
    const res = mockRes()
    m.handleSso(mockReq('127.0.0.1'), res, new URL('/sso/mint', 'http://x'))
    assert.equal(res.status, 200)
    const j = JSON.parse(res.body)
    assert.equal(j.ok, true)
    assert.match(j.url, /\/sso\?t=/)
    assert.ok(j.exp - Date.now() <= S.MAX_TTL_MS + 1000)
  })
}
