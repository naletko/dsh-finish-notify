// DSH Finish Notify — a tiny macOS notification helper for the
// dsh-finish-notify plugin.
//
// Why this exists: a notification posted through `osascript` belongs to
// Script Editor, so clicking it opens Script Editor. This helper posts the
// notification under its own app identity. Clicking it writes the Session id
// to the click file and opens dsh://open, which brings the DSH window back.
// The DSH page polls the click route and calls uiWorkspace.openSession().
//
// Usage:
//   dsh-finish-notify --title T --body B [--session ID]
//                     [--click-file PATH] [--open URL]
//
// With no --title (the way the system launches us after a notification click)
// the helper just waits for the delegate callback and exits.

import Cocoa
import UserNotifications

func parseArgs() -> [String: String] {
    var out: [String: String] = [:]
    let argv = Array(CommandLine.arguments.dropFirst())
    var i = 0
    while i < argv.count {
        let key = argv[i]
        if key.hasPrefix("--") {
            let name = String(key.dropFirst(2))
            if i + 1 < argv.count && !argv[i + 1].hasPrefix("--") {
                out[name] = argv[i + 1]
                i += 2
                continue
            }
            out[name] = "1"
        }
        i += 1
    }
    return out
}

final class Delegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        UNUserNotificationCenter.current().delegate = self
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let args = parseArgs()
        guard let title = args["title"], !title.isEmpty else {
            // Launched by the system because a notification was clicked.
            // Wait for didReceive, then leave.
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { exit(0) }
            return
        }

        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { granted, error in
            guard granted else {
                print("ERROR=not-authorized \(error?.localizedDescription ?? "")")
                exit(2)
            }

            let content = UNMutableNotificationContent()
            content.title = title
            content.body = args["body"] ?? ""
            content.sound = .default

            var info: [String: String] = ["open": args["open"] ?? "dsh://open"]
            if let session = args["session"], !session.isEmpty {
                info["sessionId"] = session
            }
            if let file = args["click-file"], !file.isEmpty {
                info["clickFile"] = file
            }
            content.userInfo = info

            let request = UNNotificationRequest(
                identifier: UUID().uuidString,
                content: content,
                trigger: nil
            )
            center.add(request) { error in
                if let error = error {
                    print("ERROR=\(error.localizedDescription)")
                    exit(1)
                }
                print("OK")
                exit(0)
            }
        }

        DispatchQueue.main.asyncAfter(deadline: .now() + 120) {
            print("ERROR=timeout")
            exit(3)
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        // Dismissing a notification (if the system reports it as a response)
        // must not open DSH or change the user's Session.
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else {
            completionHandler()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { exit(0) }
            return
        }

        let info = response.notification.request.content.userInfo
        if let file = info["clickFile"] as? String, let sid = info["sessionId"] as? String {
            let payload: [String: Any] = [
                "sessionId": sid,
                "at": Int(Date().timeIntervalSince1970 * 1000)
            ]
            if let data = try? JSONSerialization.data(withJSONObject: payload) {
                try? data.write(to: URL(fileURLWithPath: file), options: .atomic)
            }
        }
        if let raw = info["open"] as? String, let url = URL(string: raw) {
            NSWorkspace.shared.open(url)
        }
        completionHandler()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { exit(0) }
    }
}

let app = NSApplication.shared
let delegate = Delegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
