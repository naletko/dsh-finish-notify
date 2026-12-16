# Show a clickable DSH finish notification on Windows.
#
# The Host passes text and paths through the environment, never as script
# source, so a Session title cannot inject PowerShell code. The toast's whole
# body uses protocol activation; DSHFinishNotifyClick.exe handles the click.
$ErrorActionPreference = 'Stop'

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null

$appId = 'DeepSeekHarness.FinishNotify'
$helper = $env:DSH_FINISH_NOTIFY_HELPER
$clickFile = $env:DSH_FINISH_NOTIFY_CLICK_FILE
$launch = $env:DSH_FINISH_NOTIFY_LAUNCH

if ([string]::IsNullOrWhiteSpace($helper) -or -not (Test-Path -LiteralPath $helper -PathType Leaf)) {
  throw 'finish-notify: the Windows click helper is missing'
}
if ([string]::IsNullOrWhiteSpace($clickFile) -or [string]::IsNullOrWhiteSpace($launch)) {
  throw 'finish-notify: incomplete Windows notification hand-off parameters'
}

# Register our own per-user URI scheme. Windows starts the helper for a click;
# the helper writes the clicked Session id and then brings DSH to the front.
$schemeKey = 'HKCU:\Software\Classes\dsh-finish-notify'
if (-not (Test-Path -LiteralPath $schemeKey)) {
  New-Item -Path $schemeKey -Force | Out-Null
}
New-ItemProperty -LiteralPath $schemeKey -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
Set-Item -LiteralPath $schemeKey -Value 'URL:dsh-finish-notify'

$commandKey = $schemeKey + '\shell\open\command'
if (-not (Test-Path -LiteralPath $commandKey)) {
  New-Item -Path $commandKey -Force | Out-Null
}
$command = '"' + $helper + '" "' + $clickFile + '" "%1"'
Set-Item -LiteralPath $commandKey -Value $command

# The app identity used by the toast. Register it per user on first use so the
# notification is attributed to DSH and can be found in Windows notification
# settings.
$key = 'HKCU:\Software\Classes\AppUserModelId\' + $appId
if (-not (Test-Path -LiteralPath $key)) {
  New-Item -Path $key -Force | Out-Null
  New-ItemProperty -LiteralPath $key -Name DisplayName -Value 'DeepSeek Harness' -PropertyType String -Force | Out-Null
}

$title = [System.Security.SecurityElement]::Escape($env:DSH_FINISH_NOTIFY_TITLE)
$body = [System.Security.SecurityElement]::Escape($env:DSH_FINISH_NOTIFY_BODY)
$launchXml = [System.Security.SecurityElement]::Escape($launch)
$xmlText = '<toast duration="short" activationType="protocol" launch="' + $launchXml + '"><visual><binding template="ToastText02"><text id="1">' + $title + '</text><text id="2">' + $body + '</text></binding></visual></toast>'

$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($xmlText)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
