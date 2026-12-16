import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { fileURLToPath } from 'node:url'
import {
  apply, approvalDetailOf, clickFilePath, configFilePath, isLocalRequest, noticeForAttention,
  noticeForTurnEnd, pickLanguage, questionDetailOf, readConfig, sendSystemNotification,
  sessionTitleOf, windowsLaunchUrl, writeConfig,
} from '../index.js'

const windowsToastScriptPath = fileURLToPath(new URL('../windows/show-toast.ps1', import.meta.url))
const windowsHelperPath = fileURLToPath(new URL('../windows/DSHFinishNotifyClick.exe', import.meta.url))
// Keep the Windows helper's hand-off directory on the repository's volume so
// the repository check also works inside a Windows workspace sandbox, whose
// child processes may not be allowed to create files in the system TEMP.
const tmpParent = process.platform === 'win32' ? path.dirname(fileURLToPath(import.meta.url)) : os.tmpdir()
const tmp = fs.mkdtempSync(path.join(tmpParent, 'dsh-finish-notify-test-'))
try {
  assert.equal(readConfig(path.join(tmp, 'missing.json')).enabled, true)
  assert.equal(readConfig(path.join(tmp, 'missing.json')).attentionEnabled, true)
  // A 0.2.x state file has no attentionEnabled field: it must start enabled.
  writeConfig(configFilePath({ DSH_HOME: tmp }), { enabled: false, language: 'ru' })
  assert.deepEqual(readConfig(configFilePath({ DSH_HOME: tmp })), {
    enabled: false, attentionEnabled: true, language: 'ru',
  })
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

  assert.equal(noticeForAttention('approval', 'Сессия', 'Bash', 'ru').title, 'DeepSeek Harness · Нужно разрешение')
  assert.equal(noticeForAttention('approval', 'Сессия', 'Bash', 'ru').body, 'Сессия — Bash')
  assert.equal(noticeForAttention('question', 'Сессия', 'Где?', 'en').title, 'DeepSeek Harness · Question waiting')
  assert.equal(noticeForAttention('question', 'Сессия', '', 'en').body, 'Сессия')
  assert.equal(noticeForAttention('other', 'Сессия', '', 'en'), undefined)
  assert.equal(approvalDetailOf({ toolName: 'Bash', reason: 'Нужен доступ' }, 'ru'), 'Bash — Нужен доступ')
  assert.equal(approvalDetailOf({ toolName: 'Bash', displayReason: { en: 'May I?', ru: 'Можно?' } }, 'ru'), 'Bash — Можно?')
  assert.equal(questionDetailOf({ questions: [{ question: 'Где?' }, { question: 'Что?' }] }), 'Где?')
  assert.equal(questionDetailOf({}), '')

  const titleCtx = { get: () => ({ get: () => ({ title: '  План \n поездки  ' }) }) }
  assert.equal(sessionTitleOf(titleCtx, { header: {} }), 'План поездки')
  assert.equal(sessionTitleOf({ get: () => undefined }, { header: { cwd: '/tmp/my-project' } }), 'my-project')
  assert.equal(sessionTitleOf({ get: () => undefined }, {}), 'Session')

  const calls = []
  const fakeExec = async (command, args, options) => { calls.push({ command, args, options }); return { stdout: '', stderr: '' } }
  assert.equal(await sendSystemNotification('T', 'B', {
    platform: 'darwin', execFile: fakeExec, sessionId: 'session-123', clickFile: '/tmp/click.json',
  }), 'mac-helper')
  assert.match(calls[0].command.replaceAll('\\', '/'), /DSH Finish Notify\.app\/Contents\/MacOS\/dsh-finish-notify$/)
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

  assert.equal(windowsLaunchUrl(), 'dsh-finish-notify://open')
  assert.equal(windowsLaunchUrl('session-123'), 'dsh-finish-notify://open?session=session-123')
  assert.equal(windowsLaunchUrl('a b'), 'dsh-finish-notify://open?session=a%20b')

  const windowsClickFile = path.join(tmp, 'click file from toast.json')
  await sendSystemNotification('ZZTITLE', 'ZZBODY', {
    platform: 'win32', execFile: fakeExec, sessionId: 'session-123', clickFile: windowsClickFile,
  })
  const win = calls[2]
  assert.equal(win.command, 'powershell.exe')
  assert.equal(win.args[win.args.indexOf('-File') + 1], windowsToastScriptPath)
  assert.equal(win.args.includes('ZZTITLE') || win.args.includes('ZZBODY'), false, 'notification text must travel through the environment')
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_TITLE, 'ZZTITLE')
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_BODY, 'ZZBODY')
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_LAUNCH, 'dsh-finish-notify://open?session=session-123')
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_HELPER, windowsHelperPath)
  assert.equal(win.options.env.DSH_FINISH_NOTIFY_CLICK_FILE, windowsClickFile)

  const toastSource = fs.readFileSync(windowsToastScriptPath, 'utf8')
  assert.match(toastSource, /activationType="protocol"/)
  assert.match(toastSource, /launch="' \+ \$launchXml/)
  assert.match(toastSource, /'URL Protocol'/)
  assert.match(toastSource, /'HKCU:\\Software\\Classes\\dsh-finish-notify'/)
  assert.match(toastSource, /"%1"/)
  assert.match(toastSource, /CreateToastNotifier\(\$appId\)\.Show\(\$toast\)/)
  assert.ok(fs.statSync(windowsHelperPath).size > 1000, 'the compiled Windows click helper must ship with the plugin')

  assert.equal(isLocalRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:64444' } }), true)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '::1' }, headers: { host: '[::1]:64444' } }), true)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'evil.example' } }), false)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '192.168.1.5' }, headers: { host: '127.0.0.1' } }), false)

  // Exercise apply(): all routes register and a GET describes the saved state.
  // The saved turn-end switch is off, so the turn/end probes stay silent for real.
  process.env.DSH_HOME = tmp
  const routes = new Map()
  const listeners = new Map()
  const listenerOptions = new Map()
  const sent = []
  const fakeSend = async (title, body, options) => {
    sent.push({ title, body, options })
    return 'stub'
  }
  const ctx = {
    on(event, listener, options) { listeners.set(event, listener); listenerOptions.set(event, options) },
    effect(fn) { fn() },
    webServer: { register(route) { routes.set(route.path, route); return () => {} } },
    get(name) { return name === 'sessionTitle' ? { get: () => ({ title: 'Мой чат' }) } : undefined },
  }
  apply(ctx, { sendNotification: fakeSend })
  assert.equal(typeof listeners.get('approval/request'), 'function')
  assert.equal(typeof listeners.get('user-questions/request'), 'function')
  assert.equal(listenerOptions.get('approval/request')?.prepend, true)
  assert.equal(listenerOptions.get('user-questions/request')?.prepend, true)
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
  assert.deepEqual(answer.json, { ok: true, enabled: false, attentionEnabled: true })

  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { enabled: true } })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.json, { ok: true, enabled: true, attentionEnabled: true })
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).enabled, true)

  const nextResult = Symbol('next-result')
  let nextCalls = 0
  const next = async () => { nextCalls += 1; return nextResult }
  const approvalRequest = {
    agent: { session: { id: 'session-attention', header: {} } },
    toolName: 'Bash',
    reason: 'подтверждение доступа',
  }
  assert.equal(await listeners.get('approval/request')(approvalRequest, next), nextResult)
  assert.equal(nextCalls, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].title, 'DeepSeek Harness · Нужно разрешение')
  assert.equal(sent[0].body, 'Мой чат — Bash — подтверждение доступа')
  assert.equal(sent[0].options.sessionId, 'session-attention')
  assert.equal(sent[0].options.clickFile, clickFilePath())

  const questionRequest = {
    agent: { session: { id: 'session-question', header: {} } },
    questions: [{ id: 'q1', question: 'Какой вариант?' }],
  }
  assert.equal(await listeners.get('user-questions/request')(questionRequest, next), nextResult)
  assert.equal(nextCalls, 2)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].title, 'DeepSeek Harness · Нужен ответ')
  assert.equal(sent[1].body, 'Мой чат — Какой вариант?')
  assert.equal(sent[1].options.sessionId, 'session-question')

  // A request without an agent has no Session to open, but next() still runs.
  assert.equal(await listeners.get('user-questions/request')({ questions: [] }, next), nextResult)
  assert.equal(nextCalls, 3)
  assert.equal(sent.length, 2)

  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { attentionEnabled: false } })
  assert.equal(answer.status, 200)
  assert.deepEqual(answer.json, { ok: true, enabled: true, attentionEnabled: false })
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).attentionEnabled, false)
  const sentBeforeDisabled = sent.length
  assert.equal(await listeners.get('approval/request')(approvalRequest, next), nextResult)
  assert.equal(nextCalls, 4)
  assert.equal(sent.length, sentBeforeDisabled, 'switched off attention must stay quiet')

  // Saving the first switch keeps the second one untouched.
  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { enabled: true } })
  assert.deepEqual(answer.json, { ok: true, enabled: true, attentionEnabled: false })
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).attentionEnabled, false)
  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { attentionEnabled: true } })
  assert.deepEqual(answer.json, { ok: true, enabled: true, attentionEnabled: true })
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).enabled, true)

  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: { enabled: 'yes' } })
  assert.equal(answer.status, 400)
  answer = await callRoute('/api/finish-notify/config', { method: 'POST', body: {} })
  assert.equal(answer.status, 400)

  answer = await callRoute('/api/finish-notify/config', { method: 'GET', url: '/api/finish-notify/config?language=ru' })
  assert.equal(answer.json.ok, true)
  assert.equal(readConfig(path.join(tmp, 'dsh-finish-notify.json')).language, 'ru')

  // A notification click leaves a fresh Session id; one read consumes it.
  // On Windows, exercise the real compiled protocol helper, including a
  // hand-off path with spaces.
  if (process.platform === 'win32') {
    const open = 'dsh-finish-notify://open'
    const runHelper = (url) => spawnSync(windowsHelperPath, [clickFilePath(), url], {
      env: { ...process.env, DSH_FINISH_NOTIFY_NO_OPEN: '1' },
      encoding: 'utf8',
      timeout: 10000,
      windowsHide: true,
    })
    let helperRun = runHelper(`${open}?session=${encodeURIComponent('..\\not-a-session')}`)
    assert.equal(helperRun.status, 0, helperRun.stderr)
    assert.equal(fs.existsSync(clickFilePath()), false, 'an invalid Session id must not be written')
    helperRun = runHelper(open)
    assert.equal(helperRun.status, 0, helperRun.stderr)
    assert.equal(fs.existsSync(clickFilePath()), false, 'a notification without a Session only opens DSH')
    helperRun = runHelper(`${open}?session=session-clicked`)
    assert.equal(helperRun.status, 0, helperRun.stderr)
    const handoff = JSON.parse(fs.readFileSync(clickFilePath(), 'utf8'))
    assert.equal(handoff.sessionId, 'session-clicked')
    assert.ok(Number.isFinite(handoff.at) && Math.abs(Date.now() - handoff.at) < 10000, 'the helper stamps the click time')
  } else {
    fs.writeFileSync(clickFilePath(), JSON.stringify({ sessionId: 'session-clicked', at: Date.now() }))
  }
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
