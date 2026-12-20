# Alfred - agent du PC (Windows) pour le tableau de bord PhoneDash.
# Ecoute un canal ntfy secret et ne sait faire QUE ceci :
#   video (ouvre une video YouTube en plein ecran), pause / lecture, plus_fort, moins_fort, fermer.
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
        'plus_fort'  { Key 0xAF 5 }      # +10 % environ
        'moins_fort' { Key 0xAE 5 }
        'fermer'     { CloseVideo }
      }
    }
    $sr.Close(); $resp.Close()
  } catch {
    Log ("connexion : " + $_.Exception.Message)
    Start-Sleep -Seconds 5
  }
}
