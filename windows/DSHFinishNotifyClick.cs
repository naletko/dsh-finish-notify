// DSH Finish Notify — Windows protocol click helper.
//
// A toast with protocol activation asks Windows to run this executable:
//   DSHFinishNotifyClick.exe <click-file> "dsh-finish-notify://open?session=..."
//
// For a valid Session id the helper atomically writes the hand-off file read
// by the plugin Host, then opens dsh://open so DSH restores and focuses its
// main window. The browser half consumes the hand-off and opens that Session.

using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Text;
using System.Text.RegularExpressions;

namespace DshFinishNotify
{
    internal static class Program
    {
        private const string Scheme = "dsh-finish-notify";
        private const uint MoveFileReplaceExisting = 0x1;
        private const uint MoveFileWriteThrough = 0x8;
        private const int ErrorAccessDenied = 5;
        private const int ErrorSharingViolation = 32;

        private static readonly Regex SessionPattern = new Regex(
            "^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$",
            RegexOptions.CultureInvariant);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool MoveFileEx(string existingFileName, string newFileName, uint flags);

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                // Windows appends the activated URI as the last argument. The
                // fixed first argument is the hand-off path configured by the
                // Host when it registered the per-user protocol.
                if (args.Length < 2) return 2;
                string clickFile = args[0];
                string rawUrl = args[args.Length - 1];
                if (string.IsNullOrWhiteSpace(clickFile) || !Path.IsPathRooted(clickFile)) return 2;
                if (rawUrl == null) return 2;
                rawUrl = rawUrl.Trim();
                if (!rawUrl.StartsWith(Scheme + ":", StringComparison.OrdinalIgnoreCase)) return 2;

                string sessionId = SessionFrom(rawUrl);
                if (sessionId != null && SessionPattern.IsMatch(sessionId))
                {
                    WriteHandoff(clickFile, sessionId);
                }

                OpenDsh();
                return 0;
            }
            catch (Exception error)
            {
                // A protocol click has no console for diagnostics. Leave a
                // small log only when something actually failed, so a broken
                // installation can be investigated from the temp directory.
                string log = Environment.GetEnvironmentVariable("DSH_FINISH_NOTIFY_ERROR_LOG");
                if (string.IsNullOrEmpty(log)) log = Path.Combine(Path.GetTempPath(), "dsh-finish-notify-click.log");
                try
                {
                    File.AppendAllText(log, DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) + " " + error + "\n");
                }
                catch
                {
                    // Diagnostics are optional; a broken log must not mask the exit code.
                }
                return 1;
            }
        }

        private static string SessionFrom(string url)
        {
            int question = url.IndexOf('?');
            if (question < 0) return null;
            string query = url.Substring(question + 1);
            int fragment = query.IndexOf('#');
            if (fragment >= 0) query = query.Substring(0, fragment);

            foreach (string part in query.Split('&'))
            {
                int equals = part.IndexOf('=');
                if (equals <= 0) continue;
                string key = Uri.UnescapeDataString(part.Substring(0, equals));
                if (!string.Equals(key, "session", StringComparison.Ordinal)) continue;
                string value = Uri.UnescapeDataString(part.Substring(equals + 1));
                return value.Length == 0 ? null : value;
            }
            return null;
        }

        private static void WriteHandoff(string clickFile, string sessionId)
        {
            string directory = Path.GetDirectoryName(clickFile);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);

            long at = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
            string payload = "{\"sessionId\":\"" + sessionId + "\",\"at\":"
                + at.ToString(CultureInfo.InvariantCulture) + "}\n";
            string temp = clickFile + "." + Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture)
                + "." + Guid.NewGuid().ToString("N") + ".tmp";

            try
            {
                File.WriteAllText(temp, payload, new UTF8Encoding(false));
                // The Host reads and removes the hand-off once per second. A
                // replace can briefly collide with that read; retry those two
                // transient sharing errors instead of losing the click.
                for (int attempt = 0; ; attempt++)
                {
                    if (MoveFileEx(temp, clickFile, MoveFileReplaceExisting | MoveFileWriteThrough)) return;
                    int error = Marshal.GetLastWin32Error();
                    if (attempt >= 8 || (error != ErrorAccessDenied && error != ErrorSharingViolation))
                    {
                        throw new Win32Exception(error);
                    }
                    Thread.Sleep(25);
                }
            }
            finally
            {
                try
                {
                    if (File.Exists(temp)) File.Delete(temp);
                }
                catch
                {
                    // Best-effort cleanup of an unreferenced temp file.
                }
            }
        }

        private static void OpenDsh()
        {
            // Test seam: lets the repository checks exercise the hand-off
            // without raising the real DSH window.
            if (Environment.GetEnvironmentVariable("DSH_FINISH_NOTIFY_NO_OPEN") == "1") return;
            Process.Start(new ProcessStartInfo
            {
                FileName = "dsh://open",
                UseShellExecute = true,
            });
        }
    }
}
