import { collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import {
  DEFAULT_BACKUP_SCHEDULE,
  type BackupHistoryEntry,
  type BackupHistoryKind,
  type BackupScheduleConfig,
  type BackupScheduleFrequency,
  type ProgramSettings,
} from '../types';
import { recordAuditLog } from './auditService';

const LOCAL_BACKUP_HISTORY_KEY = 'tcb_backup_history_v1';
const LOCAL_BACKUP_SCHEDULE_KEY = 'tcb_backup_schedule_v1';
const MAX_LOCAL_HISTORY = 80;

export function generateBackupCode(kind: BackupHistoryKind): string {
  const prefix =
    kind === 'restore'
      ? 'RST'
      : kind === 'pre_restore_snapshot'
        ? 'PRE'
        : kind === 'recovery_test'
          ? 'TST'
          : kind.startsWith('scheduled_')
            ? 'SCH'
            : 'BKP';
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}`;
  let rand = '';
  try {
    const arr = new Uint8Array(2);
    crypto.getRandomValues(arr);
    rand = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } catch {
    rand = Math.random().toString(16).slice(2, 6).toUpperCase();
  }
  return `${prefix}-${stamp}-${rand}`;
}

export function readLocalBackupHistory(): BackupHistoryEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_BACKUP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as BackupHistoryEntry[]).slice(0, MAX_LOCAL_HISTORY)
      : [];
  } catch {
    return [];
  }
}

function appendLocalBackupHistory(entry: BackupHistoryEntry): void {
  try {
    const cur = readLocalBackupHistory();
    const deduped = [entry, ...cur.filter((e) => e.id !== entry.id)].slice(0, MAX_LOCAL_HISTORY);
    localStorage.setItem(LOCAL_BACKUP_HISTORY_KEY, JSON.stringify(deduped));
  } catch {
    // ignore storage quota errors
  }
}

export function mergeBackupHistory(
  remote: BackupHistoryEntry[],
  local: BackupHistoryEntry[]
): BackupHistoryEntry[] {
  const map = new Map<string, BackupHistoryEntry>();
  local.forEach((b) => map.set(b.id, b));
  remote.forEach((b) => map.set(b.id, b));
  return Array.from(map.values()).sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() || Date.parse(a.createdAtIso || '') || 0;
    const tb = b.createdAt?.toMillis?.() || Date.parse(b.createdAtIso || '') || 0;
    return tb - ta;
  });
}

export function computeNextBackupIso(
  frequency: BackupScheduleFrequency,
  fromIso?: string
): string | undefined {
  if (frequency === 'disabled') return undefined;
  const base = fromIso ? new Date(fromIso) : new Date();
  if (Number.isNaN(base.getTime())) return undefined;
  const days = frequency === 'daily' ? 1 : frequency === 'weekly' ? 7 : 30;
  return new Date(base.getTime() + days * 86400_000).toISOString();
}

export function readBackupScheduleConfig(settings?: ProgramSettings): BackupScheduleConfig {
  try {
    const raw = localStorage.getItem(LOCAL_BACKUP_SCHEDULE_KEY);
    const local = raw ? (JSON.parse(raw) as Partial<BackupScheduleConfig>) : {};
    return {
      ...DEFAULT_BACKUP_SCHEDULE,
      ...(settings?.backupSchedule || {}),
      ...local,
    };
  } catch {
    return {
      ...DEFAULT_BACKUP_SCHEDULE,
      ...(settings?.backupSchedule || {}),
    };
  }
}

export function isScheduledBackupDue(config: BackupScheduleConfig): boolean {
  if (config.frequency === 'disabled') return false;
  if (!config.lastScheduledBackupIso) return true;
  const nextIso =
    config.nextScheduledBackupIso ||
    computeNextBackupIso(config.frequency, config.lastScheduledBackupIso);
  if (!nextIso) return false;
  return Date.now() >= Date.parse(nextIso);
}

export async function saveBackupScheduleConfig(
  config: BackupScheduleConfig,
  actorEmail: string
): Promise<{ syncedToCloud: boolean }> {
  const normalized: BackupScheduleConfig = {
    frequency: config.frequency,
    retentionDays: Math.min(365, Math.max(7, Math.floor(Number(config.retentionDays) || 30))),
    includeStoragePolicy: Boolean(config.includeStoragePolicy),
    notifyOnFailure: Boolean(config.notifyOnFailure),
    ...(config.lastScheduledBackupIso
      ? { lastScheduledBackupIso: config.lastScheduledBackupIso }
      : {}),
    ...(config.frequency !== 'disabled'
      ? {
          nextScheduledBackupIso:
            config.nextScheduledBackupIso ||
            computeNextBackupIso(config.frequency, config.lastScheduledBackupIso),
        }
      : {}),
  };

  try {
    localStorage.setItem(LOCAL_BACKUP_SCHEDULE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore
  }

  let syncedToCloud = false;
  try {
    await updateDoc(doc(db, 'settings', 'program'), {
      backupSchedule: normalized,
      updatedBy: actorEmail.toLowerCase(),
      updatedAt: serverTimestamp(),
    });
    syncedToCloud = true;
  } catch {
    // non-fatal before rules publish
  }

  await recordAuditLog({
    category: 'backup',
    action: 'ব্যাকআপ শিডিউল পলিসি আপডেট',
    details: `ফ্রিকোয়েন্সি: ${normalized.frequency}, রিটেনশন: ${normalized.retentionDays} দিন, ব্যর্থতা নোটিফিকেশন: ${normalized.notifyOnFailure ? 'চালু' : 'বন্ধ'}`,
    actorEmail,
    actorRole: 'admin',
    targetId: 'settings/program',
    newValue: `${normalized.frequency}/${normalized.retentionDays}d`,
  });

  return { syncedToCloud };
}

export async function computeSha256Hex(text: string): Promise<string> {
  // Try server-side verification first when payload is under 850KB
  if (text.length <= 850_000 && navigator.onLine && auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      const resp = await fetch('/api/admin/backup/verify-snapshot', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ snapshotJson: text }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { ok?: boolean; checksumSha256?: string };
        if (data.ok && data.checksumSha256) return data.checksumSha256;
      }
    } catch {
      // fall through to Web Crypto
    }
  }

  try {
    const bytes = new TextEncoder().encode(text);
    const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return '';
  }
}

export async function fetchManagedBackupPolicy(): Promise<{
  ok: boolean;
  managedBackupCommand?: string;
  storageBackupPolicy?: string;
  projectId?: string;
  databaseId?: string;
}> {
  if (!auth.currentUser || !navigator.onLine) return { ok: false };
  try {
    const token = await auth.currentUser.getIdToken();
    const resp = await fetch('/api/admin/backup/policy', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return { ok: false };
    return (await resp.json()) as {
      ok: boolean;
      managedBackupCommand?: string;
      storageBackupPolicy?: string;
      projectId?: string;
      databaseId?: string;
    };
  } catch {
    return { ok: false };
  }
}

export async function recordBackupHistoryEntry(params: {
  kind: BackupHistoryKind;
  status: 'success' | 'failed' | 'verified';
  counts: BackupHistoryEntry['counts'];
  sizeBytes?: number;
  checksumSha256?: string;
  storagePolicyNote?: string;
  errorMessage?: string;
  restoredCount?: number;
  skippedCount?: number;
  actorEmail: string;
}): Promise<BackupHistoryEntry> {
  const ref = doc(collection(db, 'backupHistory'));
  const backupCode = generateBackupCode(params.kind);
  const nowIso = new Date().toISOString();
  const entry: BackupHistoryEntry = {
    id: ref.id,
    backupCode,
    kind: params.kind,
    status: params.status,
    counts: params.counts,
    ...(typeof params.sizeBytes === 'number' ? { sizeBytes: params.sizeBytes } : {}),
    ...(params.checksumSha256 ? { checksumSha256: params.checksumSha256.slice(0, 64) } : {}),
    ...(params.storagePolicyNote
      ? { storagePolicyNote: params.storagePolicyNote.slice(0, 240) }
      : {}),
    ...(params.errorMessage ? { errorMessage: params.errorMessage.slice(0, 300) } : {}),
    ...(typeof params.restoredCount === 'number' ? { restoredCount: params.restoredCount } : {}),
    ...(typeof params.skippedCount === 'number' ? { skippedCount: params.skippedCount } : {}),
    actorEmail: params.actorEmail.toLowerCase().slice(0, 160),
    createdAtIso: nowIso,
  };

  appendLocalBackupHistory(entry);

  try {
    await setDoc(ref, {
      ...entry,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal before external rules publish; kept locally
  }

  return entry;
}

export async function dispatchBackupFailureNotification(
  actorEmail: string,
  reason: string
): Promise<void> {
  const title = 'সতর্কতা: ডাটাবেজ ব্যাকআপ ব্যর্থ হয়েছে';
  const message = `ডাটাবেজ ব্যাকআপ প্রক্রিয়ায় ত্রুটি দেখা দিয়েছে।\nকারণ: ${reason.slice(0, 400)}\nঅনুগ্রহ করে সেটিংস → ব্যাকআপ ও রিকভারি প্যানেল থেকে পুনরায় ব্যাকআপ নিন।`;
  try {
    await setDoc(doc(collection(db, 'notifications')), {
      type: 'backup_alert',
      title,
      message,
      targetScope: 'user',
      targetEmail: actorEmail.toLowerCase(),
      createdBy: actorEmail.toLowerCase(),
      createdAt: serverTimestamp(),
    });
  } catch {
    try {
      await setDoc(doc(collection(db, 'notifications')), {
        type: 'account_status',
        title,
        message,
        targetScope: 'user',
        targetEmail: actorEmail.toLowerCase(),
        createdBy: actorEmail.toLowerCase(),
        createdAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  }
}
