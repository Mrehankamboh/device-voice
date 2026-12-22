$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$req = [Console]::In.ReadToEnd() | ConvertFrom-Json

function Emit($obj) {
  $obj | ConvertTo-Json -Compress -Depth 6 | Write-Output
}

function Start-MenuRoots {
  @(
    [System.IO.Path]::GetFullPath((Join-Path $env:APPDATA "Microsoft\Windows\Start Menu")),
    [System.IO.Path]::GetFullPath((Join-Path $env:ProgramData "Microsoft\Windows\Start Menu"))
  )
}

# Shells, script hosts, and admin consoles. Mirrors BLOCKED_APPS in src/windows/policy.ts.
$BlockedNames = @(
  '\bcommand prompt\b', '\bcmd\b', '\bpowershell\b', '\bpwsh\b', '\bterminal\b', '^run$',
  '\bregistry editor\b', '\bregedit\b', '\bregedt32\b', '\btask scheduler\b', '\bcomputer management\b',
  '\bservices\b', '\bmmc\b', '\bgroup policy\b', '\blocal security policy\b', '\bwindows script host\b',
  '\bwscript\b', '\bcscript\b', '\bbash\b', '\bwsl\b', '\bubuntu\b', '\bdebian\b', '\bkali\b',
  '\bwindows tools\b', '\badministrative tools\b', '\bsystem configuration\b', '\bmsconfig\b', '^uninstall'
)
$BlockedTargets = @(
  'cmd.exe', 'powershell.exe', 'powershell_ise.exe', 'pwsh.exe', 'wt.exe', 'windowsterminal.exe',
  'regedit.exe', 'regedt32.exe', 'mmc.exe', 'wscript.exe', 'cscript.exe', 'mshta.exe', 'bash.exe',
  'wsl.exe', 'wslg.exe', 'msconfig.exe', 'taskschd.msc'
)

function Test-BlockedName([string]$name) {
  $key = ($name.ToLowerInvariant() -replace '[^\p{L}\p{N}]+', ' ').Trim()
  foreach ($pattern in $BlockedNames) {
    if ($key -match $pattern) { return $true }
  }
  return $false
}

function Test-BlockedTarget([string]$target) {
  if (-not $target) { return $false }
  $leaf = [System.IO.Path]::GetFileName($target).ToLowerInvariant()
  if ($BlockedTargets -contains $leaf) { return $true }
  if ($leaf -match '^(ubuntu|debian|kali|opensuse|sles).*\.exe$') { return $true }
  if ($leaf -match '\.(msc|bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|hta)$') { return $true }
  return $false
}

$script:LnkShell = $null
function Get-LnkTarget([string]$lnk) {
  try {
    if (-not $script:LnkShell) { $script:LnkShell = New-Object -ComObject WScript.Shell }
    return [string]$script:LnkShell.CreateShortcut($lnk).TargetPath
  } catch {
    return ""
  }
}

function Test-BlockedShortcut([string]$lnk) {
  if (Test-BlockedName ([System.IO.Path]::GetFileNameWithoutExtension($lnk))) { return $true }
  return Test-BlockedTarget (Get-LnkTarget $lnk)
}

function Assert-Shortcut([string]$lnk) {
  if ($lnk -notmatch '(?i)\.lnk$') { throw "not a shortcut" }
  $full = [System.IO.Path]::GetFullPath($lnk)
  $allowed = $false
  foreach ($root in (Start-MenuRoots)) {
    if ($full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) { $allowed = $true }
  }
  if (-not $allowed) { throw "shortcut outside start menu" }
  if (-not (Test-Path -LiteralPath $full)) { throw "missing shortcut" }
  if (Test-BlockedShortcut $full) { throw "shortcut refused" }
  return $full
}

function Replace-YouTube([string]$url) {
  if ($url -notmatch '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}&autoplay=1$') { throw "url" }
  $proc = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*YouTube*" } | Select-Object -First 1
  if (-not $proc) {
    Start-Process $url | Out-Null
    return
  }
  try {
    Ensure-Ui
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
    $cond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit)
    $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
    $bar = $null
    foreach ($edit in $edits) {
      $name = ""
      try { $name = [string]$edit.Current.Name } catch {}
      if ($name -match '(?i)address|search bar|omnibox|location') { $bar = $edit; break }
    }
    if (-not $bar) { throw "bar" }
    $value = [System.Windows.Automation.ValuePattern]$bar.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $value.SetValue($url)
    $bar.SetFocus()
    Start-Sleep -Milliseconds 250
    if ([DvWin]::GetForegroundWindow() -ne $proc.MainWindowHandle) { throw "focus" }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
  } catch {
    Start-Process $url | Out-Null
  }
}

function Focus-Title([string]$title) {
  if ($title -ne "YouTube" -and $title -ne "WhatsApp") { throw "window" }
  $proc = Get-Process | Where-Object { $_.MainWindowTitle -like "*$title*" } | Select-Object -First 1
  if (-not $proc) { throw "window" }
  $shell = New-Object -ComObject WScript.Shell
  if (-not $shell.AppActivate($proc.Id)) { throw "window" }
  Start-Sleep -Milliseconds 400
}

function Ensure-Ui {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  if (-not ("DvWin" -as [type])) {
    Add-Type @"
using System;
using System.Runtime.InteropServices;
public class DvWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@
  }
}

function Get-ForegroundElement {
  Ensure-Ui
  $hwnd = [DvWin]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { return $null }
  return [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
}

function Get-AddressUrl($proc) {
  Ensure-Ui
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit)
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  foreach ($edit in $edits) {
    if ((Element-Name $edit) -notmatch '(?i)address|omnibox') { continue }
    try {
      $value = [System.Windows.Automation.ValuePattern]$edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      return [string]$value.Current.Value
    } catch {}
  }
  return ""
}

function Get-WaProc {
  $browsers = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match '^(chrome|msedge|brave)$' }
  foreach ($proc in $browsers) {
    if ((Get-AddressUrl $proc) -match '(?i)web\.whatsapp\.com') { return $proc }
  }
  return $null
}

function Focus-Proc($proc) {
  Ensure-Ui
  $hwnd = $proc.MainWindowHandle
  if ([DvWin]::IsIconic($hwnd)) { [void][DvWin]::ShowWindow($hwnd, 9) }
  [DvWin]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [void][DvWin]::SetForegroundWindow($hwnd)
  [DvWin]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 350
  if ([DvWin]::GetForegroundWindow() -ne $hwnd) { throw "focus" }
}

function Element-Name($el) {
  try { return [string]$el.Current.Name } catch { return "" }
}

function Click-Element($el) {
  try {
    $sel = [System.Windows.Automation.SelectionItemPattern]$el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
    $sel.Select()
    return
  } catch {}
  try {
    $invoke = [System.Windows.Automation.InvokePattern]$el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $invoke.Invoke()
    return
  } catch {}
  $rect = $el.Current.BoundingRectangle
  if ($rect.Width -lt 8 -or $rect.Height -lt 8) { throw "bounds" }
  $x = [int]($rect.Left + ($rect.Width / 2))
  $y = [int]($rect.Top + ($rect.Height / 2))
  [void][DvWin]::SetCursorPos($x, $y)
  Start-Sleep -Milliseconds 80
  [DvWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [DvWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
}

function Find-ChatSearch($root) {
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit)
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $fallback = $null
  foreach ($edit in $edits) {
    $label = (Element-Name $edit).Trim()
    if ($label -match '(?i)address|omnibox|location') { continue }
    if ($label -match '(?i)^search or start') { return $edit }
    if ($label -match '(?i)^search$' -and -not $fallback) { $fallback = $edit }
  }
  return $fallback
}

function Find-VisibleChat($root, [string]$query) {
  $cond = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::DataItem)
  $items = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
  $best = $null
  $bestArea = 0.0
  foreach ($el in $items) {
    $label = (Element-Name $el).Trim()
    if (-not (Name-Near $label $query)) { continue }
    $rect = $el.Current.BoundingRectangle
    $area = [double]$rect.Width * [double]$rect.Height
    if ($rect.Width -lt 40 -or $rect.Height -lt 8) { continue }
    if ($area -gt $bestArea) { $best = $el; $bestArea = $area }
  }
  return $best
}

function Name-Near([string]$label, [string]$query) {
  $got = $label.ToLower()
  $words = $query.ToLower() -split '\s+' | Where-Object { $_.Length -ge 3 }
  foreach ($word in $words) {
    if ($got.Contains($word)) { return $true }
    $stem = $word.Substring(0, [Math]::Min(4, $word.Length))
    if ($stem.Length -ge 4 -and $got.Contains($stem)) { return $true }
  }
  return $false
}

function Find-ChatRow($root, $search, [string]$query) {
  $searchRect = $search.Current.BoundingRectangle
  $floor = $searchRect.Bottom + 8
  $left = $searchRect.Left - 30
  $right = $searchRect.Right + 40
  $skip = '(?i)^(all|unread|favorites|groups|archived|whatsapp|search|new chat|chats|status|channels|communities|settings|you|meta ai)$|address|omnibox|type a message|voice and video calling'
  $best = $null
  $bestTop = [double]::MaxValue
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($el in $all) {
    $label = (Element-Name $el).Trim()
    if ($label.Length -lt 2 -or $label.Length -gt 60) { continue }
    if ($label -match $skip) { continue }
    if (-not (Name-Near $label $query)) { continue }
    if ($label -match '^\d{1,2}:\d{2}\s*(AM|PM)?$') { continue }
    $rect = $el.Current.BoundingRectangle
    $cx = $rect.Left + ($rect.Width / 2)
    if ($rect.Width -lt 20 -or $rect.Height -lt 8) { continue }
    if ($rect.Top -lt $floor -or $cx -lt $left -or $cx -gt $right) { continue }
    if ($rect.Top -lt $bestTop) { $best = $el; $bestTop = $rect.Top }
  }
  return $best
}

switch ([string]$req.cmd) {
  "list_shortcuts" {
    $items = @()
    foreach ($root in (Start-MenuRoots)) {
      if (-not (Test-Path -LiteralPath $root)) { continue }
      Get-ChildItem -LiteralPath $root -Filter *.lnk -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
        # Name check here keeps the list fast; open_shortcut also checks the resolved target.
        if (-not (Test-BlockedName $_.BaseName)) {
          $items += @{ name = $_.BaseName; lnkPath = $_.FullName }
        }
      }
    }
    Emit @{ shortcuts = $items }
  }
  "list_windows" {
    $windows = @()
    Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -First 30 | ForEach-Object {
      $windows += @{ title = $_.MainWindowTitle }
    }
    Emit @{ windows = $windows }
  }
  "open_shortcut" {
    $full = Assert-Shortcut ([string]$req.lnkPath)
    Start-Process -FilePath $full | Out-Null
    Emit @{ ok = $true }
  }
  "open_known" {
    $allow = @("notepad.exe", "calc.exe", "explorer.exe", "ms-settings:")
    $exe = [string]$req.exe
    if ($allow -notcontains $exe) { throw "refused" }
    Start-Process $exe | Out-Null
    Emit @{ ok = $true }
  }
  "open_url" {
    $uri = [Uri]([string]$req.url)
    if ($uri.Scheme -ne "http" -and $uri.Scheme -ne "https") { throw "scheme" }
    if ($uri.HostNameType -ne [System.UriHostNameType]::Dns) { throw "host" }
    if ($uri.Host -eq "localhost" -or $uri.Host -notmatch '\.' -or $uri.Host -match '\.(localhost|local)$') { throw "host" }
    $url = $uri.AbsoluteUri
    if ($url -match '^https://www\.youtube\.com/watch\?v=[A-Za-z0-9_-]{11}&autoplay=1$') {
      Replace-YouTube $url
    } else {
      Start-Process $url | Out-Null
    }
    Emit @{ ok = $true }
  }
  "focus_window" {
    Focus-Title ([string]$req.title)
    Emit @{ ok = $true }
  }
  "dial" {
    $phone = [string]$req.phone
    # Same rule as normalizePhone in src/reach.ts: international digits with the country code, no leading 0.
    if ($phone -notmatch '^[1-9]\d{10,14}$') { throw "phone" }
    Start-Process "tel:+$phone" | Out-Null
    Emit @{ ok = $true }
  }
  "whatsapp_search" {
    $name = [string]$req.name
    if ($name.Length -lt 1 -or $name.Length -gt 80) { throw "name" }
    if ($name -notmatch "^[\p{L}\p{N} .'\-]+$") { throw "name" }
    Ensure-Ui
    Add-Type -AssemblyName System.Windows.Forms
    $proc = Get-WaProc
    if (-not $proc) {
      $browser = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.ProcessName -match '^(chrome|msedge|brave)$' } | Select-Object -First 1
      if ($browser) {
        try {
          Focus-Proc $browser
          [System.Windows.Forms.SendKeys]::SendWait("^+a")
          Start-Sleep -Milliseconds 450
          $tabName = Element-Name ([System.Windows.Automation.AutomationElement]::FocusedElement)
          if ($tabName -match '(?i)tab') {
            [System.Windows.Forms.SendKeys]::SendWait("web.whatsapp.com{ENTER}")
            Start-Sleep -Milliseconds 900
          } else {
            [System.Windows.Forms.SendKeys]::SendWait("{ESC}")
          }
        } catch {
          try { [System.Windows.Forms.SendKeys]::SendWait("{ESC}") } catch {}
        }
        $proc = Get-WaProc
        if (-not $proc) { [System.Windows.Forms.SendKeys]::SendWait("{ESC}") }
      }
    }
    if (-not $proc) {
      Start-Process "https://web.whatsapp.com" | Out-Null
      $deadline = [DateTime]::UtcNow.AddSeconds(15)
      do {
        Start-Sleep -Milliseconds 500
        $proc = Get-WaProc
      } while (-not $proc -and [DateTime]::UtcNow -lt $deadline)
    }
    if (-not $proc) { throw "window" }
    Focus-Proc $proc
    $box = $null
    $root = $null
    $ready = [DateTime]::UtcNow.AddSeconds(8)
    do {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
      $box = Find-ChatSearch $root
      if ($box) { break }
      Start-Sleep -Milliseconds 400
    } while ([DateTime]::UtcNow -lt $ready)
    if (-not $box) { throw "search" }
    $visible = Find-VisibleChat $root $name
    if ($visible) {
      Click-Element $visible
      Start-Sleep -Milliseconds 500
      Emit @{ ok = $true }
      break
    }
    try { $box.SetFocus() } catch {}
    Click-Element $box
    Start-Sleep -Milliseconds 250
    if ([DvWin]::GetForegroundWindow() -ne $proc.MainWindowHandle) { throw "focus" }
    $focusedName = Element-Name ([System.Windows.Automation.AutomationElement]::FocusedElement)
    if ($focusedName -match '(?i)address|omnibox|type a message') { throw "search" }
    $typed = $name -replace '([+^%~(){}])', '{$1}'
    [System.Windows.Forms.SendKeys]::SendWait("^a{BACKSPACE}")
    [System.Windows.Forms.SendKeys]::SendWait($typed)
    Start-Sleep -Milliseconds 900
    if ([DvWin]::GetForegroundWindow() -ne $proc.MainWindowHandle) { throw "focus" }
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
    $box = Find-ChatSearch $root
    if (-not $box) { throw "search" }
    $row = Find-ChatRow $root $box $name
    if (-not $row) { throw "chat" }
    Click-Element $row
    Start-Sleep -Milliseconds 400
    Emit @{ ok = $true }
  }
  "ui_dump" {
    Ensure-Ui
    $root = Get-ForegroundElement
    $nodes = New-Object System.Collections.Generic.List[object]
    function Walk($el, $depth) {
      if ($null -eq $el -or $depth -gt 3 -or $nodes.Count -ge 80) { return }
      $name = ""
      $password = $false
      try { $name = [string]$el.Current.Name } catch {}
      try { $password = [bool]$el.Current.IsPassword } catch {}
      $sensitive = $password -or ($name -match '(?i)password|passcode|credit|card number|\bcvv\b|\bcvc\b')
      if ($sensitive) { return }
      if ($name) {
        $rect = $el.Current.BoundingRectangle
        $nodes.Add([pscustomobject]@{
          name = $name
          controlType = [string]$el.Current.ControlType.ProgrammaticName
          password = $false
          sensitive = $false
          bounds = @{ left = [int]$rect.Left; top = [int]$rect.Top; right = [int]$rect.Right; bottom = [int]$rect.Bottom }
          center = @{ x = [int]($rect.Left + ($rect.Width / 2)); y = [int]($rect.Top + ($rect.Height / 2)) }
        })
      }
      $children = $el.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
      foreach ($child in $children) { Walk $child ($depth + 1) }
    }
    if ($null -ne $root) { Walk $root 0 }
    Emit @{ nodes = $nodes }
  }
  "focused" {
    Ensure-Ui
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $focused) { Emit @{ found = $false; isPassword = $false }; break }
    $isPassword = $false
    try { $isPassword = [bool]$focused.Current.IsPassword } catch {}
    $name = ""
    try { $name = [string]$focused.Current.Name } catch {}
    if ($name -match '(?i)password|passcode') { $isPassword = $true }
    Emit @{ found = $true; isPassword = $isPassword }
  }
  "click" {
    Ensure-Ui
    $x = [int]$req.x
    $y = [int]$req.y
    if ($x -lt 0 -or $y -lt 0 -or $x -gt 20000 -or $y -gt 20000) { throw "point" }
    [DvWin]::SetCursorPos($x, $y) | Out-Null
    [DvWin]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
    [DvWin]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
    Emit @{ ok = $true }
  }
  "type_text" {
    Ensure-Ui
    $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $focused) { Emit @{ ok = $false; error = "password" }; break }
    $isPassword = $false
    try { $isPassword = [bool]$focused.Current.IsPassword } catch {}
    $name = ""
    try { $name = [string]$focused.Current.Name } catch {}
    if ($isPassword -or $name -match '(?i)password|passcode') { Emit @{ ok = $false; error = "password" }; break }
    $text = [string]$req.text
    $written = $false
    try {
      $pattern = $focused.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      ([System.Windows.Automation.ValuePattern]$pattern).SetValue($text)
      $written = $true
    } catch {}
    if (-not $written) {
      Add-Type -AssemblyName System.Windows.Forms
      $escaped = $text -replace '([+^%~(){}])', '{$1}'
      [System.Windows.Forms.SendKeys]::SendWait($escaped)
    }
    Emit @{ ok = $true }
  }
  "key" {
    $map = @{ enter = "{ENTER}"; escape = "{ESC}"; tab = "{TAB}" }
    $key = [string]$req.key
    if (-not $map.ContainsKey($key)) { throw "key" }
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.SendKeys]::SendWait($map[$key])
    Emit @{ ok = $true }
  }
  "volume" {
    Ensure-Ui
    $steps = [int]$req.steps
    if ($steps -lt -10 -or $steps -gt 10) { throw "volume" }
    if ($steps -eq 0) { Emit @{ ok = $true }; break }
    $vk = $(if ($steps -gt 0) { 0xAF } else { 0xAE })
    $times = [Math]::Abs($steps)
    for ($i = 0; $i -lt $times; $i++) {
      [DvWin]::keybd_event([byte]$vk, 0, 0, [UIntPtr]::Zero)
      [DvWin]::keybd_event([byte]$vk, 0, 2, [UIntPtr]::Zero)
    }
    Emit @{ ok = $true }
  }
  default { throw "unknown command" }
}
