# restore-window.ps1 -- bring the Xunyu window back from minimized/taskbar to foreground
# 2026-11-20: master reported only a taskbar button after double-clicking the shortcut.
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less files as ANSI and CJK comments break parsing.
$ErrorActionPreference = 'Continue'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class Win32Shell {
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int x, int y, int w, int h, bool repaint);
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
'@ -ErrorAction Stop

$log = 'E:\DeepFish\avatar\state\window-boot.log'
function Note($msg) {
    try { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') + ' restore: ' + $msg) -Encoding utf8 } catch { }
}

$proc = $null
for ($i = 0; $i -lt 30; $i++) {
    $proc = Get-Process -Name 'XunyuWebWindow' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($proc -and $proc.MainWindowHandle -ne 0) { break }
    Start-Sleep -Milliseconds 500
}
if (-not $proc -or $proc.MainWindowHandle -eq 0) {
    Note 'no window handle found'
    exit 1
}

$h = $proc.MainWindowHandle

# 1) restore (SW_RESTORE = 9)
[void][Win32Shell]::ShowWindow($h, 9)

# 2) if size/position looks broken or off-screen, recenter on the primary display
Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
$r = New-Object Win32Shell+RECT
[void][Win32Shell]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left
$ht = $r.Bottom - $r.Top
$sw = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width
$sh = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height
if ($w -lt 900 -or $ht -lt 600 -or $r.Left -lt -50 -or $r.Top -lt -50 -or $r.Left -gt ($sw - 200) -or $r.Top -gt ($sh - 200)) {
    $nw = 1200
    $nh = 860
    $nx = [int](($sw - $nw) / 2)
    $ny = [int](($sh - $nh) / 2)
    [void][Win32Shell]::MoveWindow($h, $nx, $ny, $nw, $nh, $true)
    Note ('recentered to ' + $nx + ',' + $ny + ' ' + $nw + 'x' + $nh)
}

# 3) foreground
[void][Win32Shell]::SetForegroundWindow($h)

Note ('pid=' + $proc.Id + ' restored size=' + $w + 'x' + $ht)
