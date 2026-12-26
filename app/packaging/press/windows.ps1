# Presses a button of a running app, fills a field, or says what its windows show, the way a screen reader does (trial.mjs).
#   windows.ps1 read <process>
#   windows.ps1 press <process> <the button's name> [words that stand near it]
#   windows.ps1 fill <process> <words of the field's name>   with NGTR_PRESS_WORDS
#   windows.ps1 minimize <process>, front <process> (fails while no window of it is up), quit <process>
#   windows.ps1 picture <file>   what is on the screen
param([string]$What, [string]$App, [string]$Button, [string]$Near)
$ErrorActionPreference = "Stop"
if ($What -eq "picture") {
  Add-Type -AssemblyName System.Drawing, System.Windows.Forms
  $all = [Windows.Forms.SystemInformation]::VirtualScreen
  $to = New-Object Drawing.Bitmap $all.Width, $all.Height
  [Drawing.Graphics]::FromImage($to).CopyFromScreen($all.Location, [Drawing.Point]::Empty, $all.Size)
  $to.Save($App)
  exit
}
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$A = [Windows.Automation.AutomationElement]
$ids = @(Get-Process -Name $App -ErrorAction SilentlyContinue | ForEach-Object Id)
$every = [Windows.Automation.Condition]::TrueCondition
$tops = @($A::RootElement.FindAll("Children", $every) | Where-Object { $ids -contains $_.Current.ProcessId })
if (-not $tops) { Write-Error "No window of $App" }
if ($What -eq "read") {
  foreach ($t in $tops) {
    foreach ($e in @($t) + @($t.FindAll("Descendants", $every))) {
      try { $c = $e.Current; if ($c.Name -and -not $c.IsOffscreen) { "$($c.ControlType.ProgrammaticName -replace '^ControlType\.'): $($c.Name)" } } catch {}
    }
  }
  exit
}
# The buttons of the system's own question boxes offer nothing to press, but they are windows of their own.
Add-Type -Namespace Press -Name User32 -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr w, uint m, IntPtr a, IntPtr b);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string name);
[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr w);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w, int how);
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint what, uint x, uint y, uint d, UIntPtr e);
'@
if ($What -in "minimize", "front", "quit") {
  # Its windows with a name: others are helpers that are never seen.
  $its = @($tops | Where-Object { $_.Current.Name -and $_.Current.NativeWindowHandle } | ForEach-Object { [IntPtr]$_.Current.NativeWindowHandle })
  $shown = @($its | Where-Object { [Press.User32]::IsWindowVisible($_) })
  if (-not $shown) { Write-Error "No window of $App is shown" }
  $SW_MINIMIZE = 6
  $WM_CLOSE = 0x0010
  if ($What -eq "minimize") { foreach ($w in $shown) { [void][Press.User32]::ShowWindow($w, $SW_MINIMIZE) } }
  if ($What -eq "quit") { foreach ($w in $shown) { [void][Press.User32]::PostMessage($w, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero) } }
  if ($What -eq "front" -and -not ($shown | Where-Object { -not [Press.User32]::IsIconic($_) })) { Write-Error "No window of $App is up" }
  exit
}
if ($What -eq "fill") {
  foreach ($t in $tops) {
    foreach ($e in $t.FindAll("Descendants", $every)) {
      $p = $null
      try {
        if ($e.Current.Name.Contains($Button) -and $e.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$p) -and -not $p.Current.IsReadOnly) {
          $p.SetValue($env:NGTR_PRESS_WORDS)
          exit
        }
      } catch {}
    }
  }
  Write-Error "No field $Button"
}
$BM_CLICK = 0x00F5
# The button may be inside a window that has its name. When it passes over a press, the pointer does it, as a user would.
function Press-Window($e, $top) {
  $w = [IntPtr]$e.Current.NativeWindowHandle
  $r = $e.Current.BoundingRectangle
  $in = [Press.User32]::FindWindowEx($w, [IntPtr]::Zero, "Button", $null)
  if ($in -eq [IntPtr]::Zero) { $in = $w }
  [void][Press.User32]::SetForegroundWindow([IntPtr]$top.Current.NativeWindowHandle)
  [void][Press.User32]::PostMessage($in, $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero)
  Start-Sleep 2
  if (-not [Press.User32]::IsWindowVisible($in)) { return }
  [void][Press.User32]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
  [Press.User32]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  [Press.User32]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
}
$named = New-Object Windows.Automation.PropertyCondition($A::NameProperty, $Button)
function Invoke-First($under) {
  foreach ($e in $under.FindAll("Descendants", $named)) {
    $p = $null
    if ($e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
    if ($e.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { $p.Toggle(); return $true }
    if ($e.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return $true }
    if ($e.Current.NativeWindowHandle -and $e.Current.IsEnabled) { Press-Window $e $t; return $true }
  }
  return $false
}
$walk = [Windows.Automation.TreeWalker]::ControlViewWalker
foreach ($t in $tops) {
  if (-not $Near) { if (Invoke-First $t) { exit }; continue }
  $at = @($t) + @($t.FindAll("Descendants", $every)) | Where-Object { try { $_.Current.Name.Contains($Near) } catch { $false } } | Select-Object -First 1
  while ($at -and $at -ne $A::RootElement) {
    if (Invoke-First $at) { exit }
    $at = $walk.GetParent($at)
  }
}
Write-Error "No button $Button"
