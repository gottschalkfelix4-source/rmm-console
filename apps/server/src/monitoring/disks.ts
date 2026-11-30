import type { DiskSample } from '../db/schema.js';
import type { MeshNode } from '../mesh/types.js';

export type AgentPlatform = 'windows' | 'linux' | 'mac';

export function platformOf(node: MeshNode): AgentPlatform {
  const os = (node.osdesc ?? '').toLowerCase();
  if (os.includes('windows')) return 'windows';
  if (os.includes('mac') || os.includes('darwin')) return 'mac';
  return 'linux';
}

/** Befehl je Plattform, der lokale Laufwerke mit Größe und freiem Platz ausgibt. */
export function diskCommand(platform: AgentPlatform): { type: 2 | 3; cmds: string } {
  switch (platform) {
    case 'windows':
      return {
        type: 2, // PowerShell
        cmds: "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { '{0}|{1}|{2}|{3}' -f $_.DeviceID,$_.Size,$_.FreeSpace,$_.VolumeName }",
      };
    case 'mac':
      return { type: 3, cmds: 'df -kP' };
    default:
      return { type: 3, cmds: 'df -kPT' };
  }
}

/** Dateisysteme, die keine lokalen Datenträger sind (virtuell, Netzwerk, Container-Interna) */
const SKIP_FS_TYPES = /^(tmpfs|devtmpfs|squashfs|proc|sysfs|cgroup2?|9p|nfs4?|cifs|smbfs|autofs|fuse.*|efivarfs|ramfs)$/;
const SKIP_MOUNTS = /^\/(proc|sys|dev|run|snap|etc|var\/lib\/docker|System\/Volumes\/(VM|Preboot|Update|xarts|iSCPreboot|Hardware))(\/|$)/;
const MIN_SIZE = 64 * 1024 * 1024;

export function parseDiskOutput(platform: AgentPlatform, output: string): DiskSample[] {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  if (platform === 'windows') {
    return lines
      .map((l) => l.split('|'))
      .filter((p) => p.length >= 3 && /^\d+$/.test(p[1]!) && /^\d+$/.test(p[2]!))
      .map(([name, size, free, label]) => ({ name: name!, label: label || undefined, size: Number(size), free: Number(free) }))
      .filter((d) => d.size >= MIN_SIZE);
  }

  // df -kP[T]: Filesystem [Type] 1024-blocks Used Available Capacity Mounted-on
  const header = lines.shift() ?? '';
  const hasType = /\bType\b/i.test(header);
  const seen = new Set<string>();
  const result: DiskSample[] = [];
  for (const line of lines) {
    const cols = line.split(/\s+/);
    const offset = hasType ? 1 : 0;
    if (cols.length < 6 + offset) continue;
    const fs = cols[0]!;
    const type = hasType ? cols[1]! : '';
    const blocks = Number(cols[1 + offset]);
    const avail = Number(cols[3 + offset]);
    const mount = cols.slice(5 + offset).join(' ');
    if (!Number.isFinite(blocks) || !Number.isFinite(avail)) continue;
    if (type && SKIP_FS_TYPES.test(type)) continue;
    if (!type && /^(tmpfs|devfs|map |none|udev)/.test(fs)) continue;
    if (SKIP_MOUNTS.test(mount)) continue;
    const size = blocks * 1024;
    if (size < MIN_SIZE) continue;
    const key = `${fs}:${size}`;
    if (seen.has(key)) continue; // gleiches Dateisystem mehrfach eingehängt
    seen.add(key);
    result.push({ name: mount, label: fs, size, free: avail * 1024 });
  }
  return result;
}

export const usedPercent = (d: DiskSample) => (d.size > 0 ? ((d.size - d.free) / d.size) * 100 : 0);
