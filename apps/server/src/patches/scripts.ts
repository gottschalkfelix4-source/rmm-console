import type { PatchCategory, PatchManager } from '../db/schema.js';
import type { MeshNode } from '../mesh/types.js';

/**
 * Scan- und Installationsskripte je Paketverwaltung.
 *
 * Alle Skripte geben ein einfaches Zeilenformat aus, damit sonstige Ausgaben (Warnungen,
 * Fortschritt) nicht stören:
 *   MGR|<apt|dnf|windows>
 *   PKG|<packageId>|<titel>|<kategorie>|<schwere>|<version>|<vorher>|<kb>|<bytes>|<datum>
 *   RES|<packageId>|<ok|fail>|<meldung>
 *   REBOOT|<0|1>
 *   ERR|<meldung>
 *
 * Die Skripte werden Base64-kodiert übertragen, damit mehrzeilige Skripte unabhängig davon
 * funktionieren, wie der Agent die Befehle an die Shell übergibt.
 */

export interface ScannedPatch {
  packageId: string;
  title: string;
  category: PatchCategory;
  severity: string | null;
  version: string | null;
  fromVersion: string | null;
  kb: string | null;
  sizeBytes: number | null;
  releasedAt: Date | null;
}

export interface InstallResult {
  packageId: string;
  ok: boolean;
  message: string;
}

export interface ParsedOutput {
  manager: PatchManager | null;
  patches: ScannedPatch[];
  results: InstallResult[];
  rebootRequired: boolean;
  errors: string[];
}

/** Paketverwaltung, die am Gerät vermutlich zur Verfügung steht (endgültig meldet es der Scan). */
export function patchFamily(node: MeshNode): 'windows' | 'linux' | 'unsupported' {
  const os = (node.osdesc ?? '').toLowerCase();
  if (os.includes('windows')) return 'windows';
  if (os.includes('mac') || os.includes('darwin') || os.includes('bsd')) return 'unsupported';
  return 'linux';
}

export const patchKey = (manager: PatchManager, p: Pick<ScannedPatch, 'packageId' | 'version'>) =>
  manager === 'windows' ? `win:${p.packageId}` : `${manager}:${p.packageId}=${p.version ?? ''}`;

// ---- Linux ---------------------------------------------------------------------

const LINUX_COMMON = String.raw`
export LC_ALL=C DEBIAN_FRONTEND=noninteractive
reboot_flag() {
  if [ -f /var/run/reboot-required ]; then echo "REBOOT|1"; return; fi
  if command -v needs-restarting >/dev/null 2>&1; then
    needs-restarting -r >/dev/null 2>&1; [ $? -eq 1 ] && { echo "REBOOT|1"; return; }
  fi
  echo "REBOOT|0"
}
if [ "$(id -u)" != "0" ]; then echo "ERR|Agent läuft nicht als root"; exit 0; fi
`;

const LINUX_SCAN = String.raw`
scan_apt() {
  echo "MGR|apt"
  # apt-get update endet auch dann mit 0, wenn Paketquellen nicht erreichbar sind – daher die Ausgabe prüfen
  out=$(apt-get update -q 2>&1); rc=$?
  if [ $rc -ne 0 ] || echo "$out" | grep -qE '^(E:|W: Failed to fetch|W: Some index files failed)'; then
    echo "ERR|Paketquellen nicht vollständig aktualisiert: $(echo "$out" | grep -E '^(E:|W: Failed)' | head -n 2 | cut -c1-200 | tr '\n|' '  ')"
  fi
  apt list --upgradable 2>/dev/null | awk -F'[ /]' '
    /\[upgradable from:/ {
      name=$1; origins=$2; ver=$3; from=$NF; sub(/\]$/, "", from);
      cat = (origins ~ /-security/) ? "security" : "update";
      print "PKG|" name "|" name "|" cat "||" ver "|" from "|||";
    }'
}
scan_dnf() {
  echo "MGR|dnf"
  sec=$(dnf -q updateinfo list --security 2>/dev/null | awk '{print $NF}')
  dnf -q check-update 2>/dev/null | awk -v sec="$sec" '
    BEGIN { n = split(sec, s, "\n"); for (i = 1; i <= n; i++) secpkg[s[i]] = 1 }
    /^Obsoleting/ { exit }
    NF == 3 && $1 ~ /\./ {
      name=$1; ver=$2; base=name; arch=name; sub(/\.[^.]*$/, "", base); sub(/^.*\./, "", arch);
      cat = (secpkg[base "-" ver "." arch]) ? "security" : "update";
      print "PKG|" name "|" base "|" cat "||" ver "||||";
    }'
}
if command -v apt-get >/dev/null 2>&1; then scan_apt
elif command -v dnf >/dev/null 2>&1; then scan_dnf
else echo "MGR|unsupported"; echo "ERR|Keine unterstützte Paketverwaltung (apt, dnf) gefunden"; fi
reboot_flag
`;

function linuxInstall(packages: string[]) {
  const list = packages.map(shellQuote).join(' ');
  return String.raw`
pkgs="${list.replace(/"/g, '')}"
if command -v apt-get >/dev/null 2>&1; then
  echo "MGR|apt"
  apt-get update -q >/dev/null 2>&1
  out=$(apt-get install -y -q --only-upgrade -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold -o APT::Get::Always-Include-Phased-Updates=true $pkgs 2>&1)
  rc=$?
elif command -v dnf >/dev/null 2>&1; then
  echo "MGR|dnf"
  out=$(dnf -y -q upgrade $pkgs 2>&1)
  rc=$?
else
  echo "ERR|Keine unterstützte Paketverwaltung gefunden"; exit 0
fi
if [ $rc -ne 0 ]; then echo "ERR|Installation fehlgeschlagen (Code $rc): $(echo "$out" | grep -E '^(E:|Error|error)' | head -n 3 | tr '\n|' '  ')"; fi
reboot_flag
`;
}

const shellQuote = (s: string) => (/^[A-Za-z0-9._+:~-]+$/.test(s) ? s : '');

const linuxWrap = (script: string) => {
  const b64 = Buffer.from(LINUX_COMMON + script, 'utf8').toString('base64');
  // Als Datei ausführen, nicht über stdin: apt/dpkg könnten sonst den Rest des Skripts als Eingabe lesen
  return `f=$(mktemp) && echo ${b64} | base64 -d > "$f" && sh "$f" < /dev/null; rm -f "$f"`;
};

// ---- Windows (Windows Update Agent über COM) --------------------------------------

const WIN_COMMON = String.raw`
$ErrorActionPreference = 'Stop'
function Clean([string]$s) { if ($null -eq $s) { return '' }; return ($s -replace '[\|\r\n]', ' ').Trim() }
function Category($u) {
  $names = @($u.Categories | ForEach-Object { $_.Name })
  $map = [ordered]@{ 'Security Updates'='security'; 'Critical Updates'='critical'; 'Definition Updates'='definition'; 'Update Rollups'='rollup'; 'Feature Packs'='feature'; 'Service Packs'='feature'; 'Drivers'='driver'; 'Upgrades'='upgrade'; 'Updates'='update' }
  foreach ($k in $map.Keys) { if ($names -contains $k) { return $map[$k] } }
  if ($u.Type -eq 2) { return 'driver' }
  return 'other'
}
function RebootFlag {
  $r = $false
  try { $r = (New-Object -ComObject Microsoft.Update.SystemInfo).RebootRequired } catch {}
  if (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending') { $r = $true }
  if ($r) { 'REBOOT|1' } else { 'REBOOT|0' }
}
'MGR|windows'
`;

const WIN_SCAN = String.raw`
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $result = $session.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0")
  foreach ($u in $result.Updates) {
    $kb = ($u.KBArticleIDs | Select-Object -First 1)
    if ($kb) { $kb = "KB$kb" }
    $date = ''
    try { $date = $u.LastDeploymentChangeTime.ToString('yyyy-MM-dd') } catch {}
    'PKG|{0}|{1}|{2}|{3}||||{4}|{5}|{6}' -f $u.Identity.UpdateID, (Clean $u.Title), (Category $u), (Clean $u.MsrcSeverity), $kb, [int64]$u.MaxDownloadSize, $date
  }
} catch { 'ERR|' + (Clean $_.Exception.Message) }
RebootFlag
`;

function winInstall(ids: string[]) {
  const list = ids.filter((id) => /^[0-9a-fA-F-]{36}$/.test(id)).map((id) => `'${id}'`).join(',');
  return String.raw`
$ids = @(${list})
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $result = $session.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0")
  $coll = New-Object -ComObject Microsoft.Update.UpdateColl
  foreach ($u in $result.Updates) {
    if ($ids -contains $u.Identity.UpdateID) {
      if (-not $u.EulaAccepted) { $u.AcceptEula() }
      [void]$coll.Add($u)
    }
  }
  if ($coll.Count -gt 0) {
    $dl = $session.CreateUpdateDownloader(); $dl.Updates = $coll; [void]$dl.Download()
    $inst = $session.CreateUpdateInstaller(); $inst.Updates = $coll
    $res = $inst.Install()
    for ($i = 0; $i -lt $coll.Count; $i++) {
      $r = $res.GetUpdateResult($i)
      $ok = ($r.ResultCode -eq 2 -or $r.ResultCode -eq 3)
      $msg = if ($ok) { '' } else { 'Ergebniscode {0}, HRESULT 0x{1:X8}' -f $r.ResultCode, $r.HResult }
      'RES|{0}|{1}|{2}' -f $coll.Item($i).Identity.UpdateID, $(if ($ok) { 'ok' } else { 'fail' }), $msg
    }
  }
} catch { 'ERR|' + (Clean $_.Exception.Message) }
RebootFlag
`;
}

const winWrap = (script: string) => {
  const b64 = Buffer.from(WIN_COMMON + script, 'utf16le').toString('base64');
  return `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${b64}`;
};

// ---- Öffentliche Schnittstelle ---------------------------------------------------

export function scanCommand(family: 'windows' | 'linux'): { type: 2 | 3; cmds: string } {
  return family === 'windows' ? { type: 2, cmds: winWrap(WIN_SCAN) } : { type: 3, cmds: linuxWrap(LINUX_SCAN) };
}

export function installCommand(family: 'windows' | 'linux', packageIds: string[]): { type: 2 | 3; cmds: string } {
  return family === 'windows'
    ? { type: 2, cmds: winWrap(winInstall(packageIds)) }
    : { type: 3, cmds: linuxWrap(linuxInstall(packageIds)) };
}

const CATS = new Set<string>(['security', 'critical', 'definition', 'rollup', 'feature', 'driver', 'update', 'upgrade', 'other']);

export function parseOutput(output: string): ParsedOutput {
  const out: ParsedOutput = { manager: null, patches: [], results: [], rebootRequired: false, errors: [] };
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    const f = line.split('|');
    switch (f[0]) {
      case 'MGR':
        if (['apt', 'dnf', 'windows', 'unsupported'].includes(f[1] ?? '')) out.manager = f[1] as PatchManager;
        break;
      case 'PKG': {
        const [, id, title, cat, sev, ver, from, kb, size, date] = f;
        if (!id) break;
        const released = date ? new Date(date) : null;
        out.patches.push({
          packageId: id,
          title: title || id,
          category: (CATS.has(cat ?? '') ? cat : 'other') as PatchCategory,
          severity: sev || null,
          version: ver || null,
          fromVersion: from || null,
          kb: kb || null,
          sizeBytes: size && /^\d+$/.test(size) && size !== '0' ? Number(size) : null,
          releasedAt: released && !Number.isNaN(released.getTime()) ? released : null,
        });
        break;
      }
      case 'RES':
        if (f[1]) out.results.push({ packageId: f[1], ok: f[2] === 'ok', message: f.slice(3).join('|') });
        break;
      case 'REBOOT':
        out.rebootRequired = f[1] === '1';
        break;
      case 'ERR':
        out.errors.push(f.slice(1).join('|') || 'Unbekannter Fehler');
        break;
    }
  }
  // Doppelte Einträge (z. B. Mehrfacharchitektur) zusammenfassen
  const seen = new Set<string>();
  out.patches = out.patches.filter((p) => !seen.has(p.packageId) && !!seen.add(p.packageId));
  return out;
}
