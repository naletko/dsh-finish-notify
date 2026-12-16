/**
 * Finish notification — host half.
 *
 * Watches committed `turn/end` events and asks that need the user's input.
 * Raises one native system notification for a finished turn and, separately,
 * for a pending approval or question. The two switches live in
 * `$DSH_HOME/dsh-finish-notify.json` (`enabled`, `attentionEnabled`) and are
 * served to the browser half through loopback-only routes.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

export const inject = ['webServer']

const execFileAsync = promisify(execFile)
const CONFIG_FILE_NAME = 'dsh-finish-notify.json'
const CLICK_FILE_NAME = 'dsh-finish-notify-click.json'
const CONFIG_PATH = '/api/finish-notify/config'
const TEST_PATH = '/api/finish-notify/test'
const CLICK_PATH = '/api/finish-notify/click'
const MAX_BODY = 16 * 1024
const MAX_TITLE = 160
const MAX_TEXT = 500
const CLICK_TTL_MS = 2 * 60 * 1000
const DEFAULT_CONFIG = Object.freeze({ enabled: true, attentionEnabled: true, language: null })
const MAC_HELPER_PATH = fileURLToPath(new URL(
  './macos/DSH Finish Notify.app/Contents/MacOS/dsh-finish-notify',
  import.meta.url,
))
const WINDOWS_TOAST_SCRIPT_PATH = fileURLToPath(new URL('./windows/show-toast.ps1', import.meta.url))
const WINDOWS_CLICK_HELPER_PATH = fileURLToPath(new URL('./windows/DSHFinishNotifyClick.exe', import.meta.url))
const WINDOWS_CLICK_SCHEME = 'dsh-finish-notify'

/** Spoken copy for the only two Locale ids DSH itself is sure to ship. */
const END_LABELS = {
  en: {
    app: 'DeepSeek Harness',
    completed: 'Reply finished',
    error: 'Reply failed',
    'max-tokens': 'Reply hit the output limit',
    blocked: 'Reply blocked',
  },
  ru: {
    app: 'DeepSeek Harness',
    completed: 'Ответ готов',
    error: 'Ошибка ответа',
    'max-tokens': 'Ответ достиг лимита длины',
    blocked: 'Ответ заблокирован',
  },
}

/** Copy for requests that are waiting for the user's action, not for a turn ending. */
const ATTENTION_LABELS = {
  en: {
    app: 'DeepSeek Harness',
    approval: 'Permission needed',
    question: 'Question waiting',
  },
  ru: {
    app: 'DeepSeek Harness',
    approval: 'Нужно разрешение',
    question: 'Нужен ответ',
  },
}

/** Copy for the explicit "test notification" the settings row can send. */
const TEST_COPY = {
  en: {
    title: 'DeepSeek Harness · Test notification',
    body: 'Reply-finished notifications are working.',
  },
  ru: {
    title: 'DeepSeek Harness · Проверка уведомлений',
    body: 'Уведомления о завершении ответа работают.',
  },
}

/** The DSH home directory, resolved the same way the rest of DSH resolves it. */
export function resolveDshHome(env = process.env, homedir = os.homedir) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  return configured !== '' ? configured : path.join(homedir(), '.dsh')
}

/** Absolute path of the plugin's own tiny state file. */
export function configFilePath(env = process.env, homedir = os.homedir) {
  return path.join(resolveDshHome(env, homedir), CONFIG_FILE_NAME)
}

/** Where a notification click leaves the Session to open. */
export function clickFilePath(env = process.env, homedir = os.homedir) {
  return path.join(resolveDshHome(env, homedir), CLICK_FILE_NAME)
}

/** Read the accepted state; an absent or broken file means the default (on). */
export function readConfig(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed !== null && typeof parsed === 'object') {
      return {
        enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULT_CONFIG.enabled,
        attentionEnabled: typeof parsed.attentionEnabled === 'boolean'
          ? parsed.attentionEnabled
          : DEFAULT_CONFIG.attentionEnabled,
        language: typeof parsed.language === 'string' && parsed.language !== '' ? parsed.language : null,
      }
    }
  } catch {
    // Missing, unreadable, or malformed: fall back to the documented default.
  }
  return { ...DEFAULT_CONFIG }
}

/** Write the state atomically, creating the home directory when needed. */
export function writeConfig(file, config) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

/** Collapse a Session title into one notification-sized line. */
function oneLine(value, max) {
  return String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, max).trim()
}

/** What the notification should say for this turn outcome; undefined = stay quiet. */
export function noticeForTurnEnd(kind, sessionTitle, language = 'en') {
  const labels = END_LABELS[language] ?? END_LABELS.en
  const label = labels[kind]
  if (label === undefined) return undefined
  return {
    title: `${labels.app} · ${label}`,
    body: oneLine(sessionTitle, MAX_TEXT) || labels.app,
  }
}

/** What the notification should say when a Session is waiting for the user. */
export function noticeForAttention(kind, sessionTitle, detail, language = 'en') {
  const labels = ATTENTION_LABELS[language] ?? ATTENTION_LABELS.en
  const label = labels[kind]
  if (label === undefined) return undefined
  const body = [oneLine(sessionTitle, MAX_TEXT), oneLine(detail, MAX_TEXT)]
    .filter(part => part !== '')
    .join(' — ')
  return {
    title: `${labels.app} · ${label}`,
    body: body || labels.app,
  }
}

/** Short, safe context for an approval request: tool name and, when present, its reason. */
export function approvalDetailOf(request, language = 'en') {
  if (request === null || typeof request !== 'object') return ''
  const reason = request.displayReason?.[language] ?? request.reason
  return [oneLine(request.toolName, 120), oneLine(reason, 200)]
    .filter(part => part !== '')
    .join(' — ')
}

/** Short context for a question request: the first question's text. */
export function questionDetailOf(request) {
  const first = Array.isArray(request?.questions) ? request.questions[0] : undefined
  if (first === null || typeof first !== 'object') return ''
  return oneLine(first.question ?? first.header, MAX_TEXT)
}

/** Turn-end outcomes worth a reminder. User aborts and internal markers stay quiet. */
export const NOTIFIED_OUTCOMES = Object.freeze(['completed', 'error', 'max-tokens', 'blocked'])

/** Best available title for a live Session, with a readable fallback. */
export function sessionTitleOf(ctx, session) {
  try {
    const snapshot = ctx.get('sessionTitle')?.get(session)
    if (snapshot?.title) {
      const title = oneLine(snapshot.title, MAX_TEXT)
      if (title !== '') return title
    }
  } catch {
    // A title is a nicety; the notification must not depend on the service.
  }
  const cwd = session?.header?.cwd
  if (typeof cwd === 'string' && cwd !== '') {
    const base = path.basename(cwd)
    if (base !== '' && base !== '/' && base !== '.') return base
  }
  return 'Session'
}

/** Pick a language for a notification; unknown languages fall back to English. */
export function pickLanguage(value) {
  const lang = String(value ?? '').toLowerCase()
  return Object.keys(END_LABELS).find(id => lang === id || lang.startsWith(`${id}-`)) ?? 'en'
}

/**
 * URI a Windows toast activates when clicked. It carries only the Session id;
 * the click helper adds the click time and writes the same hand-off document
 * the macOS helper writes. Without a Session (the test notification) a click
 * only brings DSH forward.
 */
export function windowsLaunchUrl(sessionId) {
  const base = `${WINDOWS_CLICK_SCHEME}://open`
  const id = typeof sessionId === 'string' ? sessionId.trim() : ''
  return id === '' ? base : `${base}?session=${encodeURIComponent(id)}`
}

/**
 * Show a native notification on the current operating system.
 * @param {string} title - bold summary line.
 * @param {string} body - second line, never markup.
 * @param {{platform?: string, execFile?: Function, env?: Record<string, string>, sessionId?: string, clickFile?: string, windowsClickHelperPath?: string, windowsToastScriptPath?: string}} [options] - test seams.
 * @returns {Promise<string>} the delivery channel that accepted the request.
 */
export async function sendSystemNotification(title, body, options = {}) {
  const platform = options.platform ?? process.platform
  const run = options.execFile ?? execFileAsync
  const cleanTitle = oneLine(title, MAX_TITLE) || 'DeepSeek Harness'
  const cleanBody = oneLine(body, MAX_TEXT)

  if (platform === 'darwin') {
    // The bundled helper owns the notification, so clicking it does not open
    // Script Editor. It writes the Session id and asks DSH to come forward.
    const helper = options.macHelperPath ?? MAC_HELPER_PATH
    const helperArgs = ['--title', cleanTitle, '--body', cleanBody]
    if (typeof options.sessionId === 'string' && options.sessionId !== '') {
      helperArgs.push('--session', options.sessionId)
    }
    if (typeof options.clickFile === 'string' && options.clickFile !== '') {
      helperArgs.push('--click-file', options.clickFile)
    }
    helperArgs.push('--open', 'dsh://open')
    try {
      await run(helper, helperArgs, { timeout: 130000 })
      return 'mac-helper'
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      // A checkout without the built helper: keep notifications working, but
      // say how to get the clickable macOS notification.
      console.warn('finish-notify: macOS helper is missing; using osascript. Run `bash macos/build.sh` to enable click-to-open.')
    }

    const script = [
      'on run argv',
      'set theTitle to item 1 of argv',
      'set theBody to item 2 of argv',
      'display notification theBody with title theTitle',
      'end run',
    ].join('\n')
    await run('/usr/bin/osascript', ['-e', script, cleanTitle, cleanBody], { timeout: 20000 })
    return 'osascript'
  }

  if (platform === 'win32') {
    // Clicking the toast activates our per-user URI scheme. Windows starts the
    // small helper, which records the clicked Session and opens dsh://open to
    // restore DSH. `-File` is passed as its own argv entry, so spaces in the
    // installed plugin path need no shell quoting.
    const helper = options.windowsClickHelperPath ?? WINDOWS_CLICK_HELPER_PATH
    const toastScript = options.windowsToastScriptPath ?? WINDOWS_TOAST_SCRIPT_PATH
    const handoffFile = options.clickFile ?? clickFilePath()
    await run('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', toastScript,
    ], {
      timeout: 30000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        ...options.env,
        DSH_FINISH_NOTIFY_TITLE: cleanTitle,
        DSH_FINISH_NOTIFY_BODY: cleanBody,
        DSH_FINISH_NOTIFY_LAUNCH: windowsLaunchUrl(options.sessionId),
        DSH_FINISH_NOTIFY_HELPER: helper,
        DSH_FINISH_NOTIFY_CLICK_FILE: handoffFile,
      },
    })
    return 'windows-toast'
  }

  if (platform === 'linux') {
    await run('notify-send', ['--app-name=DeepSeek Harness', cleanTitle, cleanBody], { timeout: 20000 })
    return 'notify-send'
  }

  throw new Error(`finish-notify: no notification channel for platform ${platform}`)
}

/** Whether an address really is loopback. */
function isLoopbackAddress(address) {
  const value = String(address ?? '').trim()
  return value === '::1'
    || value === 'localhost'
    || /^127(?:\.\d{1,3}){3}$/u.test(value)
    || /^::ffff:127(?:\.\d{1,3}){3}$/u.test(value)
}

/** Conservative local-only gate, including a DNS-rebinding Host check. */
export function isLocalRequest(req) {
  if (!isLoopbackAddress(req.socket?.remoteAddress)) return false
  const host = String(req.headers?.host ?? '').trim().toLowerCase()
  if (host === '') return true
  const hostname = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]
  return hostname === 'localhost'
    || hostname === '[::1]'
    || hostname === '::1'
    || /^127(?:\.\d{1,3}){3}$/u.test(hostname)
}

/** Read a bounded JSON request body. */
function readJsonBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let raw = ''
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      raw += chunk
      if (raw.length > limit) fail(new Error('Request body is too large'))
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      if (raw.trim() === '') return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('Invalid JSON payload'))
      }
    })
    req.on('error', fail)
  })
}

/** Answer with one JSON object. */
function sendJson(res, status, payload) {
  const json = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'Cache-Control': 'no-store',
  })
  res.end(json)
}

/** The active DSH UI language, when a client asks for config. */
function languageFromQuery(req) {
  try {
    const language = new URL(req.url ?? '/', 'http://localhost').searchParams.get('language')
    return language === null ? null : pickLanguage(language)
  } catch {
    return null
  }
}

/**
 * Host entry. Both switches are served from this plugin's own state file, so
 * the choice survives restarts without touching the user's profile patch.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning host context.
 * @param {{sendNotification?: typeof sendSystemNotification}} [options] - optional delivery seam for checks.
 */
export function apply(ctx, options = {}) {
  const file = configFilePath()
  let state = readConfig(file)
  const sendNotification = typeof options?.sendNotification === 'function'
    ? options.sendNotification
    : sendSystemNotification

  const save = (next) => {
    writeConfig(file, next)
    state = next
  }

  const show = (title, body, sessionId) => {
    try {
      void Promise.resolve(sendNotification(title, body, {
        sessionId,
        clickFile: clickFilePath(),
      })).catch((error) => {
        console.warn(`finish-notify: could not show a notification: ${error?.message ?? String(error)}`)
      })
    } catch (error) {
      console.warn(`finish-notify: could not show a notification: ${error?.message ?? String(error)}`)
    }
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'turn/end') return
    if (session?.header?.origin === 'subagent') return
    if (!state.enabled) return
    const kind = event.data?.reason?.kind
    if (!NOTIFIED_OUTCOMES.includes(kind)) return
    const notice = noticeForTurnEnd(kind, sessionTitleOf(ctx, session), state.language ?? 'en')
    if (notice === undefined) return
    show(notice.title, notice.body, String(session.id))
  })

  const showAttention = (kind, agent, detail) => {
    if (!state.attentionEnabled) return
    const session = agent?.session
    if (session === undefined || session === null) return
    const notice = noticeForAttention(kind, sessionTitleOf(ctx, session), detail, state.language ?? 'en')
    if (notice === undefined) return
    show(notice.title, notice.body, String(session.id))
  }

  const handleAttention = (kind, detailOf) => (request, next) => {
    try {
      showAttention(kind, request?.agent, detailOf(request))
    } catch (error) {
      // A notification is a reminder; it must never alter or block the request.
      console.warn(`finish-notify: could not show a notification: ${error?.message ?? String(error)}`)
    }
    return next()
  }

  // Prepend: an answerer later in this waterfall may claim the request without
  // calling next(). Our reminder must run before it, then pass the request on.
  ctx.on('approval/request', handleAttention('approval', request =>
    approvalDetailOf(request, state.language ?? 'en')), { global: true, prepend: true })
  ctx.on('user-questions/request', handleAttention('question', questionDetailOf), { global: true, prepend: true })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CONFIG_PATH,
    handler: async (req, res) => {
      if (!isLocalRequest(req)) {
        sendJson(res, 403, { ok: false, error: 'This endpoint only answers requests from this machine' })
        return
      }
      try {
        if (req.method === 'GET' || req.method === 'HEAD') {
          const language = languageFromQuery(req)
          if (language !== null && language !== state.language) {
            try {
              save({ ...state, language })
            } catch {
              // Remembering the language is best-effort; the checkbox still answers.
            }
          }
          sendJson(res, 200, {
            ok: true,
            enabled: state.enabled,
            attentionEnabled: state.attentionEnabled,
          })
          return
        }
        if (req.method === 'POST' || req.method === 'PUT') {
          const body = await readJsonBody(req)
          if (body === null || typeof body !== 'object') {
            sendJson(res, 400, { ok: false, error: 'Expected a JSON object' })
            return
          }
          const hasEnabled = Object.hasOwn(body, 'enabled')
          const hasAttentionEnabled = Object.hasOwn(body, 'attentionEnabled')
          if ((!hasEnabled && !hasAttentionEnabled)
              || (hasEnabled && typeof body.enabled !== 'boolean')
              || (hasAttentionEnabled && typeof body.attentionEnabled !== 'boolean')) {
            sendJson(res, 400, { ok: false, error: 'Expected { enabled?: boolean, attentionEnabled?: boolean }' })
            return
          }
          save({
            ...state,
            ...(hasEnabled ? { enabled: body.enabled } : {}),
            ...(hasAttentionEnabled ? { attentionEnabled: body.attentionEnabled } : {}),
          })
          sendJson(res, 200, {
            ok: true,
            enabled: state.enabled,
            attentionEnabled: state.attentionEnabled,
          })
          return
        }
        sendJson(res, 405, { ok: false, error: `Method ${req.method} is not supported` })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ? String(error.message) : String(error) })
      }
    },
  }), 'finish-notify: config route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: TEST_PATH,
    handler: async (req, res) => {
      if (!isLocalRequest(req)) {
        sendJson(res, 403, { ok: false, error: 'This endpoint only answers requests from this machine' })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: `Method ${req.method} is not supported` })
        return
      }
      try {
        const body = await readJsonBody(req)
        const language = pickLanguage(body?.language ?? state.language ?? 'en')
        const copy = TEST_COPY[language] ?? TEST_COPY.en
        await sendSystemNotification(copy.title, copy.body)
        sendJson(res, 200, { ok: true })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ? String(error.message) : String(error) })
      }
    },
  }), 'finish-notify: test route')

  // One notification click hands back the Session the Host knew when it sent
  // the notification. The page consumes this once and opens that Session.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: CLICK_PATH,
    handler: async (req, res) => {
      if (!isLocalRequest(req)) {
        sendJson(res, 403, { ok: false, error: 'This endpoint only answers requests from this machine' })
        return
      }
      if (req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: `Method ${req.method} is not supported` })
        return
      }
      let sessionId = null
      try {
        const parsed = JSON.parse(fs.readFileSync(clickFilePath(), 'utf8'))
        const at = Number(parsed?.at)
        if (typeof parsed?.sessionId === 'string' && parsed.sessionId !== ''
            && Number.isFinite(at) && Date.now() - at <= CLICK_TTL_MS) {
          sessionId = parsed.sessionId
        }
      } catch {
        // No pending click (or an unreadable one): simply report no target.
      } finally {
        try {
          fs.unlinkSync(clickFilePath())
        } catch {
          // Already gone; nothing to consume.
        }
      }
      sendJson(res, 200, { ok: true, sessionId })
    },
  }), 'finish-notify: click route')
}
