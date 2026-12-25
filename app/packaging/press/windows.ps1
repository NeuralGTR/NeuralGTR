# Presses a button of a running app, or says what its windows show, the way a screen reader does (try.mjs handover).
#   windows.ps1 read <process>
#   windows.ps1 press <process> <the button's name> [words that stand near it]
param([string]$What, [string]$App, [string]$Button, [string]$Near)
$ErrorActionPreference = "Stop"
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
Add-Type -Namespace Press -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr w, uint m, IntPtr a, IntPtr b); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);'
$BM_CLICK = 0x00F5
$named = New-Object Windows.Automation.PropertyCondition($A::NameProperty, $Button)
function Invoke-First($under) {
  foreach ($e in $under.FindAll("Descendants", $named)) {
    $p = $null
    if ($e.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return $true }
    if ($e.TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return $true }
    $w = $e.Current.NativeWindowHandle
    if ($w -and $e.Current.IsEnabled) {
      # One that isn't in front passes over a press.
      [void][Press.User32]::SetForegroundWindow([IntPtr]$t.Current.NativeWindowHandle)
      return [Press.User32]::PostMessage([IntPtr]$w, $BM_CLICK, [IntPtr]::Zero, [IntPtr]::Zero)
    }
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
