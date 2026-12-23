$ErrorActionPreference='Continue'; New-Item -ItemType Directory out -Force | Out-Null; Add-Type -AssemblyName System.Windows.Forms,System.Drawing
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public class W { delegate bool P(IntPtr h, IntPtr l); [DllImport("user32.dll")] static extern bool EnumWindows(P p, IntPtr l); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n); [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
public static List<string> All(uint[] ids) { var o=new List<string>(); EnumWindows((h,l)=>{ uint p; GetWindowThreadProcessId(h, out p); if (Array.IndexOf(ids,p)>=0) { var s=new StringBuilder(300); GetWindowText(h,s,300); if (s.Length>0) o.Add((IsWindowVisible(h)?"SHOWN  ":"hidden ")+s); } return true; }, IntPtr.Zero); return o; } }
"@
$exe=(Get-ChildItem build/dist -Directory)[0].FullName + '\Inbetween.exe'; $data="$env:APPDATA\Inbetween"; $exe
function Shot($n) { $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); try { $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save("$PWD/out/$n.png") } catch { "no picture: $_" } }
function Look($n) { $p=@(Get-Process Inbetween -ErrorAction SilentlyContinue); "--- $n : $($p.Count) processes, note: $(Get-Content $data\start.json -Raw -ErrorAction SilentlyContinue)"; if ($p.Count) { [W]::All([uint32[]]@($p.Id)) | Where-Object { $_ -notmatch 'MSCTF|Default IME' } }; Shot $n }
function Shut { Get-Process Inbetween -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void]$_.CloseMainWindow() }; Start-Sleep 3; "left after closing: $(@(Get-Process Inbetween -ErrorAction SilentlyContinue).Count)" }
Start-Process $exe; Start-Sleep 8; Look 1-normal; Shut
Start-Process $exe; Start-Sleep 5; Look 2-again
$w=(Get-Process Inbetween | Where-Object MainWindowHandle -ne 0)[0].MainWindowHandle; [void][W]::ShowWindow($w,0); Start-Sleep 1; Look 3-hidden; Start-Process $exe; Start-Sleep 3; Look 4-hidden-then-opened-again; Shut
for ($k=1; $k -le 2; $k++) { Start-Process $exe; for ($i=0; $i -lt 400; $i++) { if ((Get-Content $data\start.json -Raw -ErrorAction SilentlyContinue) -match '"starting":true') { break }; Start-Sleep -Milliseconds 10 }; Get-Process Inbetween | Stop-Process -Force; Start-Sleep 1; Look "5-ended-early-$k"; Start-Process $exe; Start-Sleep 7; Look "6-after-fall-$k"; Shut }
Start-Process $exe -ArgumentList '--user-data-dir=C:\fresh'; Start-Sleep 7; Look 7-other-folder; Shut
