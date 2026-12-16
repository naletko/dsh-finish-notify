/**
 * Finish notification — browser half.
 *
 * One row in Settings → General → Notifications. The Host owns the checkbox
 * state and the actual notifications; this half only shows the toggle and the
 * "send a test notification" link.
 */
window.__ModuleLoader__.load({
  id: 'dsh-finish-notify',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useId, useState } = React

    const NS = 'finish-notify'
    const CONFIG_URL = '/api/finish-notify/config'
    const TEST_URL = '/api/finish-notify/test'
    const CLICK_URL = '/api/finish-notify/click'

    const en = {
      'settings.title': 'Notify when a turn ends',
      'settings.description': 'Show a system notification when the agent finishes a turn — with a reply, an error, or a stop. Works even when the DeepSeek Harness window is hidden or in the background.',
      'settings.loadError': 'Could not load this setting. Try reopening Settings.',
      'settings.saveError': 'Could not save. Please try again.',
      'settings.test': 'Show a test notification',
      'settings.testSent': 'Test notification sent. If no banner appears, check notification settings on this computer.',
      'settings.testFailed': 'Could not send the test notification. Check that notifications are allowed on this computer.',
      'attention.title': 'Notify when input is needed',
      'attention.description': 'Show a system notification when the agent is waiting for your permission or an answer to a question.',
      'attention.loadError': 'Could not load this setting. Try reopening Settings.',
      'attention.saveError': 'Could not save. Please try again.',
    }
    const ru = {
      'settings.title': 'Уведомлять о завершении хода',
      'settings.description': 'Показывать системное уведомление, когда агент завершил ход — с ответом, ошибкой или остановлен. Работает, даже если окно DeepSeek Harness свёрнуто или не в фокусе.',
      'settings.loadError': 'Не удалось загрузить настройку. Попробуйте снова открыть Настройки.',
      'settings.saveError': 'Не удалось сохранить. Попробуйте ещё раз.',
      'settings.test': 'Показать тестовое уведомление',
      'settings.testSent': 'Тестовое уведомление отправлено. Если баннера нет, проверьте уведомления в настройках системы.',
      'settings.testFailed': 'Не удалось отправить тестовое уведомление. Проверьте, что уведомления разрешены на этом компьютере.',
      'attention.title': 'Уведомлять, когда нужно разрешение или ответ',
      'attention.description': 'Показывать системное уведомление, когда агент ждёт вашего разрешения или ответа на вопрос.',
      'attention.loadError': 'Не удалось загрузить настройку. Попробуйте снова открыть Настройки.',
      'attention.saveError': 'Не удалось сохранить. Попробуйте ещё раз.',
    }

    const CSS = [
      ".finish-notify-row{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:16px 0;}",
      ".finish-notify-copy{min-width:0;}",
      ".finish-notify-title{font-size:14px;line-height:20px;}",
      ".finish-notify-description{margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}",
      ".finish-notify-message{margin-top:4px;font-size:12px;line-height:18px;}",
      ".finish-notify-error{color:var(--dsw-alias-state-error-primary);}",
      ".finish-notify-status{color:var(--dsw-alias-label-secondary);}",
      ".finish-notify-test{margin-top:6px;padding:0;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12px;line-height:18px;text-align:left;text-decoration:underline;text-underline-offset:2px;cursor:pointer;}",
      ".finish-notify-test:disabled{cursor:default;opacity:.5;}",
      ".finish-notify-test:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:2px;}",
      ".finish-notify-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l2);cursor:pointer;}",
      ".finish-notify-switch[aria-checked='true']{background:var(--dsw-alias-brand-primary);}",
      ".finish-notify-switch:disabled{cursor:default;opacity:.5;}",
      ".finish-notify-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;}",
      ".finish-notify-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform 120ms ease;}",
      ".finish-notify-switch[aria-checked='true'] .finish-notify-thumb{transform:translateX(16px);}",
      "@media (prefers-reduced-motion: reduce){.finish-notify-thumb{transition:none;}}",
    ].join('\n')

    /** Read one JSON answer, turning an unsuccessful status or payload into an exception. */
    async function readJson(response) {
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || data === null || data.ok !== true) {
        throw new Error(data !== null && typeof data.error === 'string' ? data.error : `Request failed (${response.status})`)
      }
      return data
    }

    /** The language the DSH page is showing right now. */
    function pageLanguage() {
      try {
        return String(document.documentElement.lang || navigator.language || 'en').toLowerCase()
      } catch {
        return 'en'
      }
    }

    /**
     * General-settings row for the switch. Props are supplied by the slot
     * owner: `t` from the locale service, `useRemoteAccess` and the standard
     * hooks are available but not needed for a plain local preference.
     */
    function FinishNotifyRow({ t }) {
      const baseId = useId()
      const titleId = `${baseId}-title`
      const descriptionId = `${baseId}-description`
      const messageId = `${baseId}-message`
      const [settings, setSettings] = useState({
        phase: 'loading', enabled: false, saving: false, failed: false,
        testing: false, test: 'idle',
      })

      useEffect(() => {
        let alive = true
        const link = new AbortController()
        void fetch(`${CONFIG_URL}?language=${encodeURIComponent(pageLanguage())}`, {
          method: 'GET', cache: 'no-store', signal: link.signal,
        })
          .then(readJson)
          .then((data) => {
            if (alive) setSettings(prev => ({ ...prev, phase: 'ready', enabled: data.enabled === true }))
          })
          .catch(() => {
            if (alive) setSettings(prev => ({ ...prev, phase: 'error' }))
          })
        return () => { alive = false; link.abort() }
      }, [])

      const toggle = useCallback(() => {
        if (settings.phase !== 'ready' || settings.saving) return
        const enabled = !settings.enabled
        setSettings(prev => ({ ...prev, saving: true, failed: false, test: 'idle' }))
        void fetch(CONFIG_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        })
          .then(readJson)
          .then((data) => {
            setSettings(prev => ({ ...prev, saving: false, enabled: data.enabled === true }))
          })
          .catch(() => {
            setSettings(prev => ({ ...prev, saving: false, failed: true }))
          })
      }, [settings.phase, settings.saving, settings.enabled])

      const test = useCallback(() => {
        if (settings.testing || settings.phase !== 'ready' || !settings.enabled) return
        setSettings(prev => ({ ...prev, testing: true, test: 'sending', failed: false }))
        void fetch(TEST_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ language: pageLanguage() }),
        })
          .then(readJson)
          .then(() => { setSettings(prev => ({ ...prev, testing: false, test: 'sent' })) })
          .catch(() => { setSettings(prev => ({ ...prev, testing: false, test: 'failed' })) })
      }, [settings.testing, settings.phase])

      const busy = settings.phase !== 'ready' || settings.saving
      const failure = settings.phase === 'error'
        ? t('settings.loadError')
        : settings.failed ? t('settings.saveError') : null
      const message = failure !== null
        ? failure
        : settings.test === 'sent' ? t('settings.testSent')
          : settings.test === 'failed' ? t('settings.testFailed') : null
      const messageRole = message === null ? undefined : failure !== null || settings.test === 'failed' ? 'alert' : 'status'

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'finish-notify-row' },
          h('div', { className: 'finish-notify-copy' },
            h('div', { className: 'finish-notify-title', id: titleId }, t('settings.title')),
            h('div', { className: 'finish-notify-description', id: descriptionId }, t('settings.description')),
            h('button', {
              type: 'button',
              className: 'finish-notify-test',
              disabled: settings.phase !== 'ready' || settings.testing || !settings.enabled,
              onClick: test,
            }, t('settings.test')),
            h('div', {
              className: `finish-notify-message ${messageRole === 'alert' ? 'finish-notify-error' : 'finish-notify-status'}`,
              id: messageId,
              role: messageRole,
              'aria-live': 'polite',
            }, message ?? ''),
          ),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': settings.enabled === true,
            'aria-labelledby': titleId,
            'aria-describedby': `${descriptionId} ${messageId}`,
            className: 'finish-notify-switch',
            disabled: busy,
            onClick: toggle,
          }, h('span', { className: 'finish-notify-thumb', 'aria-hidden': true })),
        ),
      )
    }

    /** Second row: notifications while the agent waits for a permission or an answer. */
    function AttentionNotifyRow({ t }) {
      const baseId = useId()
      const titleId = `${baseId}-title`
      const descriptionId = `${baseId}-description`
      const messageId = `${baseId}-message`
      const [settings, setSettings] = useState({
        phase: 'loading', attentionEnabled: false, saving: false, failed: false,
      })

      useEffect(() => {
        let alive = true
        const link = new AbortController()
        void fetch(`${CONFIG_URL}?language=${encodeURIComponent(pageLanguage())}`, {
          method: 'GET', cache: 'no-store', signal: link.signal,
        })
          .then(readJson)
          .then((data) => {
            if (alive) {
              setSettings(prev => ({ ...prev, phase: 'ready', attentionEnabled: data.attentionEnabled === true }))
            }
          })
          .catch(() => {
            if (alive) setSettings(prev => ({ ...prev, phase: 'error' }))
          })
        return () => { alive = false; link.abort() }
      }, [])

      const toggle = useCallback(() => {
        if (settings.phase !== 'ready' || settings.saving) return
        const attentionEnabled = !settings.attentionEnabled
        setSettings(prev => ({ ...prev, saving: true, failed: false }))
        void fetch(CONFIG_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ attentionEnabled }),
        })
          .then(readJson)
          .then((data) => {
            setSettings(prev => ({
              ...prev, saving: false, attentionEnabled: data.attentionEnabled === true,
            }))
          })
          .catch(() => {
            setSettings(prev => ({ ...prev, saving: false, failed: true }))
          })
      }, [settings.phase, settings.saving, settings.attentionEnabled])

      const busy = settings.phase !== 'ready' || settings.saving
      const failure = settings.phase === 'error'
        ? t('attention.loadError')
        : settings.failed ? t('attention.saveError') : null

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'finish-notify-row' },
          h('div', { className: 'finish-notify-copy' },
            h('div', { className: 'finish-notify-title', id: titleId }, t('attention.title')),
            h('div', { className: 'finish-notify-description', id: descriptionId }, t('attention.description')),
            h('div', {
              className: `finish-notify-message ${failure !== null ? 'finish-notify-error' : 'finish-notify-status'}`,
              id: messageId,
              role: failure !== null ? 'alert' : undefined,
              'aria-live': 'polite',
            }, failure ?? ''),
          ),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': settings.attentionEnabled === true,
            'aria-labelledby': titleId,
            'aria-describedby': `${descriptionId} ${messageId}`,
            className: 'finish-notify-switch',
            disabled: busy,
            onClick: toggle,
          }, h('span', { className: 'finish-notify-thumb', 'aria-hidden': true })),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, ru }), 'finish-notify: dictionaries')
        ctx.slots.inject('settings.general.group.notifications.item', () => ctx.slots.register({
          name: 'settings.general.group.notifications.item',
          id: 'finish-notify',
          order: 0,
          locale: NS,
        }, FinishNotifyRow))
        ctx.slots.inject('settings.general.group.notifications.item', () => ctx.slots.register({
          name: 'settings.general.group.notifications.item',
          id: 'finish-notify-attention',
          order: 1,
          locale: NS,
        }, AttentionNotifyRow))

        // A notification click leaves a Session id for this page. It may
        // arrive while the window is gaining focus after dsh://open, or while
        // we are already focused, so both a focus check and a visible-page
        // timer look for it. The Host consumes the hand-off once.
        let checking = false
        let pendingOpen = null
        const checkClick = async () => {
          if (checking) return
          try {
            if (document.visibilityState === 'hidden') return
          } catch {
            return
          }
          checking = true
          try {
            const data = await readJson(await fetch(CLICK_URL, { method: 'GET', cache: 'no-store' }))
            if (typeof data.sessionId === 'string' && data.sessionId !== '') {
              pendingOpen = data.sessionId
            }
          } catch {
            // No pending click, or a transient Host error. Try again later.
          } finally {
            checking = false
          }
          if (pendingOpen !== null) {
            try {
              ctx.uiWorkspace.openSession(pendingOpen)
              pendingOpen = null
            } catch {
              // The Session may not be ready just after DSH launches; the
              // next tick retries. A deleted Session just stays unresolved.
            }
          }
        }
        ctx.effect(() => {
          const timer = setInterval(() => { void checkClick() }, 1000)
          const onFocus = () => { void checkClick() }
          window.addEventListener('focus', onFocus)
          void checkClick()
          return () => {
            clearInterval(timer)
            window.removeEventListener('focus', onFocus)
          }
        }, 'finish-notify: notification click handoff')
      },
    }
  },
})
