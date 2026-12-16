/**
 * Finish notification — host half.
 *
 * Watches committed `turn/end` events and raises one native system
 * notification for every top-level session turn that finished. The checkbox is
 * the single `enabled` boolean in `$DSH_HOME/dsh-finish-notify.json`, served
 * to the browser half through two loopback-only routes.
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
const DEFAULT_CONFIG = Object.freeze({ enabled: true, language: null })
const MAC_HELPER_PATH = fileURLToPath(new URL(
  './macos/DSH Finish Notify.app/Contents/MacOS/dsh-finish-notify',
  import.meta.url,
))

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

/** Our own AUMID for a Windows toast; registered per user on first use. */
const WINDOWS_APP_ID = 'DeepSeekHarness.FinishNotify'

/**
 * A PowerShell 5 snippet that registers the per-user AUMID once, then shows a
 * plain two-line toast. Text travels through the environment, never through
 * the script source, so session titles cannot inject PowerShell code.
 */
const WINDOWS_TOAST_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null',
  `$appId = '${WINDOWS_APP_ID}'`,
  "$key = 'HKCU:\\Software\\Classes\\AppUserModelId\\' + $appId",
  'if (-not (Test-Path -LiteralPath $key)) {',
  '  New-Item -Path $key -Force | Out-Null',
  "  New-ItemProperty -LiteralPath $key -Name DisplayName -Value 'DeepSeek Harness' -PropertyType String -Force | Out-Null",
  '}',
  '$title = [System.Security.SecurityElement]::Escape($env:DSH_FINISH_NOTIFY_TITLE)',
  '$body = [System.Security.SecurityElement]::Escape($env:DSH_FINISH_NOTIFY_BODY)',
  "$xmlText = '<toast duration=\"short\"><visual><binding template=\"ToastText02\"><text id=\"1\">' + $title + '</text><text id=\"2\">' + $body + '</text></binding></visual></toast>'",
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  '$xml.LoadXml($xmlText)',
  '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)',
].join('\r\n')

/**
 * Show a native notification on the current operating system.
 * @param {string} title - bold summary line.
 * @param {string} body - second line, never markup.
 * @param {{platform?: string, execFile?: Function, env?: Record<string, string>, sessionId?: string, clickFile?: string}} [options] - test seams.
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
    const encoded = Buffer.from(WINDOWS_TOAST_SCRIPT, 'utf16le').toString('base64')
    await run('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-EncodedCommand', encoded,
    ], {
      timeout: 30000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        ...options.env,
        DSH_FINISH_NOTIFY_TITLE: cleanTitle,
        DSH_FINISH_NOTIFY_BODY: cleanBody,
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
 * Host entry. The checkbox is served from this plugin's own state file, so the
 * choice survives restarts without touching the user's profile patch.
 * @param {import('@deepseek-ai/cordis').Context} ctx - owning host context.
 */
export function apply(ctx) {
  const file = configFilePath()
  let state = readConfig(file)

  const save = (next) => {
    writeConfig(file, next)
    state = next
  }

  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'turn/end') return
    if (session?.header?.origin === 'subagent') return
    if (!state.enabled) return
    const kind = event.data?.reason?.kind
    if (!NOTIFIED_OUTCOMES.includes(kind)) return
    const notice = noticeForTurnEnd(kind, sessionTitleOf(ctx, session), state.language ?? 'en')
    if (notice === undefined) return
    void sendSystemNotification(notice.title, notice.body, {
      sessionId: String(session.id),
      clickFile: clickFilePath(),
    }).catch((error) => {
      console.warn(`finish-notify: could not show a notification: ${error?.message ?? String(error)}`)
    })
  })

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
          sendJson(res, 200, { ok: true, enabled: state.enabled })
          return
        }
        if (req.method === 'POST' || req.method === 'PUT') {
          const body = await readJsonBody(req)
          if (body === null || typeof body !== 'object' || typeof body.enabled !== 'boolean') {
            sendJson(res, 400, { ok: false, error: 'Expected { enabled: boolean }' })
            return
          }
          save({ ...state, enabled: body.enabled })
          sendJson(res, 200, { ok: true, enabled: state.enabled })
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
