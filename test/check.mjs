import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import {
  apply, clickFilePath, configFilePath, isLocalRequest, noticeForTurnEnd, pickLanguage, readConfig,
  sendSystemNotification, sessionTitleOf, writeConfig,
} from '../index.js'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-finish-notify-test-'))
try {
  assert.equal(readConfig(path.join(tmp, 'missing.json')).enabled, true)
  writeConfig(configFilePath({ DSH_HOME: tmp }), { enabled: false, language: 'ru' })
  assert.deepEqual(readConfig(configFilePath({ DSH_HOME: tmp })), { enabled: false, language: 'ru' })
  assert.equal(configFilePath({ DSH_HOME: tmp }), path.join(tmp, 'dsh-finish-notify.json'))

  assert.equal(noticeForTurnEnd('aborted', 'x'), undefined)
  assert.equal(noticeForTurnEnd('interrupted', 'x'), undefined)
  assert.equal(noticeForTurnEnd('forked', 'x'), undefined)
  assert.equal(noticeForTurnEnd('completed', 'Мой чат', 'ru').title, 'DeepSeek Harness · Ответ готов')
  assert.equal(noticeForTurnEnd('completed', 'Мой чат', 'ru').body, 'Мой чат')
  assert.equal(noticeForTurnEnd('error', 'x', 'en').title, 'DeepSeek Harness · Reply failed')
  assert.equal(noticeForTurnEnd('completed', 'x', 'zh').title, 'DeepSeek Harness · Reply finished')
  assert.equal(pickLanguage('ru-RU'), 'ru')
  assert.equal(pickLanguage('de'), 'en')

  const titleCtx = { get: () => ({ get: () => ({ title: '  План \n поездки  ' }) }) }
  assert.equal(sessionTitleOf(titleCtx, { header: {} }), 'План поездки')
  assert.equal(sessionTitleOf({ get: () => undefined }, { header: { cwd: '/tmp/my-project' } }), 'my-project')
  assert.equal(sessionTitleOf({ get: () => undefined }, {}), 'Session')

  const calls = []
  const fakeExec = async (command, args, options) => { calls.push({ command, args, options }); return { stdout: '', stderr: '' } }
  assert.equal(await sendSystemNotification('T', 'B', {
    platform: 'darwin', execFile: fakeExec, sessionId: 'session-123', clickFile: '/tmp/click.json',
  }), 'mac-helper')
  assert.match(calls[0].command, /DSH Finish Notify\.app\/Contents\/MacOS\/dsh-finish-notify$/)
  assert.deepEqual(calls[0].args.slice(0, 4), ['--title', 'T', '--body', 'B'])
  assert.deepEqual(calls[0].args.slice(4, 8), ['--session', 'session-123', '--click-file', '/tmp/click.json'])
  assert.deepEqual(calls[0].args.slice(-2), ['--open', 'dsh://open'])

  const fallback = []
  const missingHelper = async (command, args, options) => {
    fallback.push({ command, args, options })
    if (command.includes('DSH Finish Notify')) throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
    return { stdout: '', stderr: '' }
  }
  assert.equal(await sendSystemNotification('T', 'B', { platform: 'darwin', execFile: missingHelper }), 'osascript')
  assert.equal(fallback[1].command, '/usr/bin/osascript')
  assert.match(fallback[1].args[1], /display notification/)

  await sendSystemNotification('T', 'B', { platform: 'linux', execFile: fakeExec })
  assert.equal(calls[1].command, 'notify-send')
  assert.deepEqual(calls[1].args.slice(-2), ['T', 'B'])

  await sendSystemNotification('ZZTITLE', 'ZZBODY', { platform: 'win32', execFile: fakeExec })
  const win = calls[2]
  assert.equal(win.command, 'powershell.exe')
  const encoded = win.args[win.args.indexOf('-EncodedCommand') + 1]
  const decoded = Buffer.from(encoded, 'base64').toString('utf16le')
  assert.match(decoded, /ToastNotificationManager/)
  assert.equal(decoded.includes('ZZTITLE') || decoded.includes('ZZBODY'), false, 'notification text must travel through the environment')
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_TITLE, 'ZZTITLE')
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_BODY, 'ZZBODY')

  assert.equal(isLocalRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:64444' } }), true)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '::1' }, headers: { host: '[::1]:64444' } }), true)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'evil.example' } }), false)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '192.168.1.5' }, headers: { host: '127.0.0.1' } }), false)

  // Exercise apply(): both routes register and a GET describes the saved state.
  // The saved switch is off, so the turn/end probes stay silent for real.
  process.env.DSH_HOME = tmp
  const routes = new Map()
  const listeners = new Map()
  const ctx = {
    on(event, listener) { listeners.set(event, listener) },
    effect(fn) { fn() },
    webServer: { register(route) { routes.set(route.path, route); return () => {} } },
    get(name) { return name === 'sessionTitle' ? { get: () => ({ title: 'Мой чат' }) } : undefined },
  }
  apply(ctx)
  assert.deepEqual([...routes.keys()].sort(), ['/api/finish-notify/click', '/api/finish-notify/config', '/api/finish-notify/test'])
  listeners.get('session/event')({ id: 's1', header: {} }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  listeners.get('session/event')({ id: 's2', header: { origin: 'subagent' } }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  listeners.get('session/event')({ id: 's3', header: {} }, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })

  const callRoute = async (routePath, { method = 'GET', url = routePath, body } = {}) => {
    const req = new EventEmitter()
    req.method = method
    req.url = url
    req.headers = { host: '127.0.0.1:64444' }
    req.socket = { remoteAddress: '127.0.0.1' }
    let responseText = ''
    const res = {
      writeHead(status) { this.status = status },
      end(payload) { responseText = payload },
    }
    const pending = routes.get(routePath).handler(req, res)
    if (body !== undefined) { req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end') }
    else if (method !== 'GET') { req.emit('end') }
    await pending
    return { status: res.status, json: JSON.parse(responseText) }
  }

  let answer = await callRoute('/api/finish-notify/config')
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.json, { ok: true, enabled: false })

  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { enabled: true } })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.json, { ok: true, enabled: true })
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).enabled, true)

  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { enabled: 'yes' } })
  assert.equal(answer.status, 400)

  answer = await callRoute('/api/finish-notify/config', { method: 'GET', url: '/api/finish-notify/config?language=ru' })
  assert.equal(answer.json.ok, true)
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).language, 'ru')

  // A notification click leaves a fresh Session id; one read consumes it.
  fs.writeFileSync(clickFilePath(), JSON.stringify({ sessionId: 'session-clicked', at: Date.now() }))
  answer = await callRoute('/api/finish-notify/click')
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.json, { ok: true, sessionId: 'session-clicked' })
  assert.equal(fs.existsSync(clickFilePath()), false)
  answer = await callRoute('/api/finish-notify/click')
  assert.deepEqual(answer.json, { ok: true, sessionId: null })

  fs.writeFileSync(clickFilePath(), JSON.stringify({ sessionId: 'stale', at: Date.now() - 10 * 60 * 1000 }))
  answer = await callRoute('/api/finish-notify/click')
  assert.deepEqual(answer.json, { ok: true, sessionId: null })

  console.log('finish-notify checks passed')
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
