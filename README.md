# dsh-finish-notify

A small DeepSeek Harness plugin: it shows a native system notification when the
agent finishes a turn, and separately when the agent is waiting for your
permission or an answer to a question. Clicking a notification brings DSH
forward and opens that conversation. The switches are in **Settings → General
→ Notifications**: **Notify when a turn ends** and **Notify when input is
needed**.

## Install

In DSH Desktop open **Plugins → Add plugin** (the arrow menu has **Install a
third-party plugin**) and paste:

```
https://github.com/naletko/dsh-finish-notify
```

DSH installs the Git repository with pnpm, so Git must be available on the
machine (on Windows, install Git for Windows if it is missing). Alternatively
enter the package name from npm when it is published there.

Confirm **Turn-end notification** is enabled in **Plugins → Installed**. If
the settings row does not appear, reload the window (Cmd+R on macOS) or restart
DSH.

The plugin supports DSH Desktop `0.3.0-rc.3` through `0.4.x`. Its `engines.dsh`
range is `>=0.3.0-rc.3 <0.5.0-0`; a DSH outside that range refuses the bundle.
Version 0.3.2 is qualified against DSH `0.4.0-rc.1` and keeps the earlier
`0.3.0` behaviour.

## Use

1. Open **Settings → General → Notifications**.
2. Leave **Notify when a turn ends** («Уведомлять о завершении хода») on — the
   default. The Host listens for a committed `turn/end` of a top-level session.
   It stays quiet for subagent sessions and for turns the user aborted. It
   notifies for a completed turn, an error, a reply cut off at the output
   limit, and a blocked turn.
3. Leave **Notify when input is needed** («Уведомлять, когда нужно разрешение
   или ответ») on — also the default. It notifies when the agent raises an
   `approval/request` (a tool or action needs your permission) or a
   `user-questions/request` (the agent asks you a question). The body carries
   the session title and short context: the tool name and reason for an
   approval, or the first question.
4. Press **Show a test notification** (enabled only while the turn-end switch
   is on) to check the operating-system side for the turn-end path.

These attention notifications are only reminders. They do not approve anything
and do not show a button to answer inside the notification: the decision or
answer is still entered in DSH.

Both switches are saved in `$DSH_HOME/dsh-finish-notify.json` (`enabled`,
`attentionEnabled`). Turning either off only mutes those notifications; it
does not stop the agent. An older state file without `attentionEnabled` starts
with it on.

## Where notifications come from

| System | Channel | Note |
| --- | --- | --- |
| macOS | bundled helper `macos/DSH Finish Notify.app` → `UNUserNotificationCenter` | The app bundle is in the repository (built on Apple Silicon). On a Mac with another CPU architecture run `bash macos/build.sh` once; it needs Xcode Command Line Tools. On first use macOS asks to allow notifications for **DSH Finish Notify**. |
| Windows | PowerShell → `ToastNotificationManager` → `windows/DSHFinishNotifyClick.exe` on click | Registers a per-user AppUserModelID (`DeepSeekHarness.FinishNotify`) and a per-user `dsh-finish-notify:` URI handler on first use. The repository includes the small .NET Framework click helper and its C# source. |
| Linux | `notify-send` | Uses the notification daemon already installed on the desktop. Also untested here. |

The notification is sent by the Host, so it can arrive while the DSH window is
minimized, hidden, or closed and the app is still running.

If the macOS helper is missing, the Host falls back to `osascript`. That fallback
does show a notification, but macOS attributes it to Script Editor (clicking it
opens Script Editor).

## Clicking the notification

Clicking the notification starts a small platform helper:

- On macOS the bundled helper writes the Session id and opens `dsh://open`,
  which brings the DSH window forward.
- On Windows the toast uses protocol activation with `dsh-finish-notify:`. The
  registered click helper writes the same hand-off file, then opens
  `dsh://open` to restore and focus DSH. This works from Action Center too,
  because the click time is recorded when the toast is activated.

The DSH page polls the Host's click route, consumes the pending Session id and
calls its workspace navigation to open that conversation. Clicking a
notification for a deleted Session only brings DSH forward. Clicking the test
notification also only brings DSH forward, because it has no Session.

Linux notifications do not have a click-to-open handler.

## If no banner appears

- Check Focus / Do Not Disturb and the per-app notification settings of the OS.
- On macOS, allow **DSH Finish Notify** to show notifications. The system's
  **Notifications → Notification Center → When mirroring or sharing display**
  setting can also suppress banners while a screen share or capture is active.
- On Windows, check Focus assist and that notifications are on for the app.
- The test link's success message only means the operating system accepted the
  request; Focus or per-app settings may still suppress the banner.

## Scope and limits

- It covers two request types only: `approval/request` and
  `user-questions/request`. Another pending-interaction type is not notified
  separately.
- It does not know whether you are currently looking at that session, so it
  also notifies when the turn finishes or a question arrives in the
  conversation on screen.
- A turn-end notification names the session; it does not include reply text.
  An attention notification also carries a short context (tool name/reason or
  the first question).
- On macOS the banner and the click handoff were verified locally. On Windows
  the toast protocol activation, click helper, hand-off and Host route are
  covered by the repository checks and were exercised on Windows with DSH
  Desktop `0.3.0-rc.3`; Linux was not exercised here.

## Development

- `index.js` — Host half: watches turn-end and user-input requests, serves the
  notification routes, keeps the state file.
- `client.js` — browser half: the two settings rows and the click handoff.
- `cordis.patch.yml` — inserts the Host row `finish-notify`.
- `macos/FinishNotify.swift` and `macos/build.sh` — the macOS helper source and
  its build script.
- `windows/DSHFinishNotifyClick.cs` and `windows/build.ps1` — the Windows click
  helper source and its build script. Rebuild with
  `powershell -ExecutionPolicy Bypass -File windows/build.ps1` if changed.
- `windows/show-toast.ps1` — Windows toast markup and per-user protocol
  registration.
- `test/check.mjs` — small helper checks.
