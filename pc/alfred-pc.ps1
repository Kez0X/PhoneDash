# Alfred - agent du PC (Windows) pour le tableau de bord PhoneDash.
# Ecoute un canal ntfy secret et ne sait faire QUE ceci :
#   video (ouvre une video YouTube en plein ecran), pause / lecture, son (plus/moins fort, couper, remettre, niveau), fermer.
# Rien d'autre n'est execute : les messages inconnus sont ignores.
# Configuration : %LOCALAPPDATA%\Alfred\config.txt (code=..., cible=fixe). Journal : alfred.log a cote.

$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$dir = Join-Path $env:LOCALAPPDATA 'Alfred'
$cfg = Get-Content (Join-Path $dir 'config.txt') -Raw | ConvertFrom-StringData
if ($cfg.code -notmatch '^[a-z0-9]{12}$') { exit 1 }
$topic = 'alfred-pc-' + $cfg.code
$me = if ($cfg.cible) { $cfg.cible } else { 'fixe' }
$browserDir = Join-Path $dir 'Navigateur'
$log = Join-Path $dir 'alfred.log'
function Log($m) {
  Add-Content -Path $log -Value ("{0:dd/MM HH:mm:ss} {1}" -f (Get-Date), $m)
  if ((Get-Item $log).Length -gt 200KB) { Get-Content $log -Tail 300 | Set-Content $log }
}

Add-Type -Namespace Alfred -Name W -MemberDefinition @'
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);
[DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, System.UIntPtr extra);
[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
'@

# Volume du haut-parleur par defaut (API audio de Windows)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace AlfredAudio {
  [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume {
    int f(); int g(); int h(); int i();
    int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
    int j();
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int k(); int l(); int m(); int n();
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
    int GetMute(out bool pbMute);
  }
  [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { int Activate(ref Guid id, int clsCtx, int activationParams, out IAudioEndpointVolume aev); }
  [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { int f(); int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint); }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorComObject { }
  public class Vol {
    static IAudioEndpointVolume Ep() {
      var en = new MMDeviceEnumeratorComObject() as IMMDeviceEnumerator;
      IMMDevice dev = null; Marshal.ThrowExceptionForHR(en.GetDefaultAudioEndpoint(0, 1, out dev));
      IAudioEndpointVolume ep = null; var id = typeof(IAudioEndpointVolume).GUID;
      Marshal.ThrowExceptionForHR(dev.Activate(ref id, 23, 0, out ep)); return ep;
    }
    public static float Level {
      get { float v = 0; Marshal.ThrowExceptionForHR(Ep().GetMasterVolumeLevelScalar(out v)); return v; }
      set { Marshal.ThrowExceptionForHR(Ep().SetMasterVolumeLevelScalar(Math.Max(0f, Math.Min(1f, value)), Guid.Empty)); }
    }
    public static bool Mute {
      get { bool m; Marshal.ThrowExceptionForHR(Ep().GetMute(out m)); return m; }
      set { Marshal.ThrowExceptionForHR(Ep().SetMute(value, Guid.Empty)); }
    }
  }
}
'@
function SetVol($delta, $level) {
  try {
    [AlfredAudio.Vol]::Mute = $false
    if ($null -ne $level) { [AlfredAudio.Vol]::Level = [float]($level / 100) }
    else { [AlfredAudio.Vol]::Level = [AlfredAudio.Vol]::Level + $delta }
  } catch {   # secours : touches de volume
    Log ("volume : " + $_.Exception.Message)
    if ($delta -gt 0) { Key 0xAF 5 } elseif ($delta -lt 0) { Key 0xAE 5 }
  }
}

function Key([byte]$vk, [int]$n = 1) {
  for ($i = 0; $i -lt $n; $i++) {
    [Alfred.W]::keybd_event($vk, 0, 0, [UIntPtr]::Zero)
    [Alfred.W]::keybd_event($vk, 0, 2, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
  }
}
function WakeScreen {
  [void][Alfred.W]::SetThreadExecutionState(0x3)        # rallume l'ecran
  [Alfred.W]::mouse_event(1, 1, 0, 0, [UIntPtr]::Zero)   # petit mouvement de souris
  [Alfred.W]::mouse_event(1, -1, 0, 0, [UIntPtr]::Zero)
}
function CloseVideo {
  Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" |
    Where-Object { $_.CommandLine -like "*$browserDir*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
function Video($id) {
  if ($id -notmatch '^[\w-]{11}$') { return }
  WakeScreen
  CloseVideo
  Start-Sleep -Milliseconds 600
  $url = "https://kez0x.github.io/PhoneDash/pc/player.html?v=$id"
  Start-Process 'msedge.exe' -ArgumentList @(
    "--user-data-dir=`"$browserDir`"", "--app=$url", '--start-fullscreen',
    '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check')
}

Log "demarrage ($me)"
$since = '90s'
$seen = @{}
while ($true) {
  try {
    $req = [Net.HttpWebRequest]::Create("https://ntfy.sh/$topic/json?since=$since")
    $req.Timeout = 30000
    $req.ReadWriteTimeout = 120000   # ntfy envoie un signe de vie toutes les 45 s
    $resp = $req.GetResponse()
    $sr = New-Object IO.StreamReader($resp.GetResponseStream())
    while ($null -ne ($line = $sr.ReadLine())) {
      $e = $line | ConvertFrom-Json
      if ($e.event -ne 'message' -or $seen.ContainsKey($e.id)) { continue }
      $seen[$e.id] = 1
      $since = $e.id
      if (([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - $e.time) -gt 90) { continue }   # trop ancien
      try { $m = $e.message | ConvertFrom-Json } catch { continue }
      if ($m.cible -ne $me) { continue }
      Log ("{0} {1}" -f $m.cmd, $m.title)
      switch ($m.cmd) {
        'video'      { Video $m.id }
        'pause'      { Key 0xB3 }        # touche multimedia lecture/pause
        'lecture'    { Key 0xB3 }
        'plus_fort'  { SetVol 0.1 $null }
        'moins_fort' { SetVol -0.1 $null }
        'regler_volume' { SetVol 0 ([int]$m.niveau) }
        'couper_son'   { try { [AlfredAudio.Vol]::Mute = $true } catch { Key 0xAD } }
        'remettre_son' { try { [AlfredAudio.Vol]::Mute = $false } catch { Key 0xAF; Key 0xAE } }
        'fermer'     { CloseVideo }
      }
    }
    $sr.Close(); $resp.Close()
  } catch {
    Log ("connexion : " + $_.Exception.Message)
    Start-Sleep -Seconds 5
  }
}
