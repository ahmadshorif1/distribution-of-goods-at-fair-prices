import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import type { AuditActionCategory, AuditLogEntry, UserRole } from '../types';

const LOCAL_AUDIT_KEY = 'tcb_audit_logs_v1';
const MAX_LOCAL_LOGS = 200;

export function readLocalAuditLogs(): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_AUDIT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is AuditLogEntry =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.action === 'string' &&
          typeof item.actorEmail === 'string'
      )
      .slice(0, MAX_LOCAL_LOGS);
  } catch {
    return [];
  }
}

function appendLocalAuditLog(entry: AuditLogEntry): void {
  try {
    const current = readLocalAuditLogs();
    const deduped = [entry, ...current.filter((e) => e.id !== entry.id)].slice(0, MAX_LOCAL_LOGS);
    localStorage.setItem(LOCAL_AUDIT_KEY, JSON.stringify(deduped));
  } catch {
    // ignore storage quota errors
  }
}

export async function recordAuditLog(params: {
  category: AuditActionCategory;
  action: string;
  details: string;
  actorEmail: string;
  actorRole: UserRole;
  targetId?: string;
}): Promise<void> {
  const iso = new Date().toISOString();
  const cleanAction = params.action.trim().slice(0, 120);
  const cleanDetails = params.details.trim().slice(0, 400);
  const cleanActor = params.actorEmail.trim().toLowerCase().slice(0, 160);
  const cleanTarget = params.targetId ? params.targetId.trim().slice(0, 160) : undefined;

  const logRef = doc(collection(db, 'auditLogs'));
  const localEntry: AuditLogEntry = {
    id: logRef.id,
    category: params.category,
    action: cleanAction,
    details: cleanDetails,
    actorEmail: cleanActor,
    actorRole: params.actorRole,
    ...(cleanTarget ? { targetId: cleanTarget } : {}),
    createdAtIso: iso,
  };

  // Always mirror locally for instant display & resilience before rules publish
  appendLocalAuditLog(localEntry);

  try {
    await setDoc(logRef, {
      category: params.category,
      action: cleanAction,
      details: cleanDetails,
      actorEmail: cleanActor,
      actorRole: params.actorRole,
      ...(cleanTarget ? { targetId: cleanTarget } : {}),
      createdAtIso: iso,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal: external Firebase rules may not include /auditLogs yet
  }
}

export function mergeAuditLogs(
  firestoreLogs: AuditLogEntry[],
  localLogs: AuditLogEntry[]
): AuditLogEntry[] {
  const map = new Map<string, AuditLogEntry>();
  localLogs.forEach((l) => map.set(l.id, l));
  firestoreLogs.forEach((l) => map.set(l.id, l));
  return Array.from(map.values()).sort((a, b) => {
    const ta =
      a.createdAt?.toMillis?.() ||
      (a.createdAtIso ? Date.parse(a.createdAtIso) || 0 : 0);
    const tb =
      b.createdAt?.toMillis?.() ||
      (b.createdAtIso ? Date.parse(b.createdAtIso) || 0 : 0);
    return tb - ta;
  });
}
