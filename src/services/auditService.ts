import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { AuditActionCategory, AuditActionResult, AuditLogEntry, UserRole } from '../types';

const LOCAL_AUDIT_KEY = 'tcb_audit_logs_v1';
const MAX_LOCAL_LOGS = 400;

/**
 * Masks a 10-17 digit National ID so full NID is never exposed in audit logs or reports when masked.
 * Example: "9550745864" -> "9550****64"
 */
export function maskNid(nid: string | undefined | null): string {
  const clean = String(nid || '').replace(/\D/g, '');
  if (clean.length < 6) return clean ? '****' : '—';
  const head = clean.slice(0, 4);
  const tail = clean.slice(-2);
  return `${head}${'*'.repeat(Math.max(4, clean.length - 6))}${tail}`;
}

/**
 * Redacts passwords, auth tokens, scrypt hashes, and full 10-17 digit NIDs from audit log text
 * (Feature 08 & Global Security 5.2).
 */
export function maskSensitiveText(raw: string): string {
  if (!raw) return '';
  let out = String(raw);
  // Redact Bearer / JWT / scrypt / password assignments
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  out = out.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[TOKEN_REDACTED]');
  out = out.replace(/scrypt\$[a-f0-9]+\$[a-f0-9]+/gi, '[HASH_REDACTED]');
  out = out.replace(
    /(password|passwd|pwd|secret|api[_-]?key|token)\s*[:=]\s*[^\s,;]+/gi,
    '$1=[REDACTED]'
  );
  // Mask standalone 10-17 digit numbers that are NOT 11-digit BD mobile phones starting with 01
  out = out.replace(/\b(\d{10,17})\b/g, (digits) => {
    if (digits.length === 11 && digits.startsWith('01')) {
      return `${digits.slice(0, 3)}*****${digits.slice(-3)}`;
    }
    return maskNid(digits);
  });
  return out;
}

export function generateAuditLogCode(): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  let rand = '';
  try {
    const arr = new Uint8Array(3);
    crypto.getRandomValues(arr);
    rand = Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase().slice(0, 5);
  } catch {
    rand = Math.random().toString(16).slice(2, 7).toUpperCase();
  }
  return `AUD-${stamp}-${rand}`;
}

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
  actorUid?: string;
  targetId?: string;
  previousValue?: string;
  newValue?: string;
  area?: string;
  result?: AuditActionResult;
  requestId?: string;
}): Promise<AuditLogEntry> {
  const iso = new Date().toISOString();
  const logCode = generateAuditLogCode();
  const cleanAction = maskSensitiveText(params.action.trim()).slice(0, 120);
  const cleanDetails = maskSensitiveText(params.details.trim()).slice(0, 400);
  const cleanActor = params.actorEmail.trim().toLowerCase().slice(0, 160);
  const cleanActorUid = (params.actorUid || auth.currentUser?.uid || '').trim().slice(0, 128) || undefined;
  const cleanTarget = params.targetId
    ? maskSensitiveText(params.targetId.trim()).slice(0, 160)
    : undefined;
  const cleanPrev = params.previousValue
    ? maskSensitiveText(params.previousValue.trim()).slice(0, 240)
    : undefined;
  const cleanNext = params.newValue
    ? maskSensitiveText(params.newValue.trim()).slice(0, 240)
    : undefined;
  const cleanArea = params.area ? params.area.trim().slice(0, 80) : undefined;
  const cleanResult: AuditActionResult = params.result || 'success';
  const cleanReqId = params.requestId ? params.requestId.trim().slice(0, 80) : undefined;

  const logRef = doc(collection(db, 'auditLogs'));
  const localEntry: AuditLogEntry = {
    id: logRef.id,
    logCode,
    category: params.category,
    action: cleanAction,
    details: cleanDetails,
    ...(cleanActorUid ? { actorUid: cleanActorUid } : {}),
    actorEmail: cleanActor,
    actorRole: params.actorRole,
    ...(cleanTarget ? { targetId: cleanTarget } : {}),
    ...(cleanPrev ? { previousValue: cleanPrev } : {}),
    ...(cleanNext ? { newValue: cleanNext } : {}),
    ...(cleanArea ? { area: cleanArea } : {}),
    result: cleanResult,
    ...(cleanReqId ? { requestId: cleanReqId } : {}),
    createdAtIso: iso,
  };

  // Always mirror locally for instant display & resilience before rules publish
  appendLocalAuditLog(localEntry);

  try {
    await setDoc(logRef, {
      logCode,
      category: params.category,
      action: cleanAction,
      details: cleanDetails,
      ...(cleanActorUid ? { actorUid: cleanActorUid } : {}),
      actorEmail: cleanActor,
      actorRole: params.actorRole,
      ...(cleanTarget ? { targetId: cleanTarget } : {}),
      ...(cleanPrev ? { previousValue: cleanPrev } : {}),
      ...(cleanNext ? { newValue: cleanNext } : {}),
      ...(cleanArea ? { area: cleanArea } : {}),
      result: cleanResult,
      ...(cleanReqId ? { requestId: cleanReqId } : {}),
      createdAtIso: iso,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Legacy-rules fallback with original core fields & allowed categories
    const legacyCategory =
      params.category === 'fraud' || params.category === 'offline_sync' || params.category === 'report'
        ? 'settings'
        : params.category === 'stock' || params.category === 'limit'
          ? 'product'
          : params.category === 'complaint'
            ? 'user_management'
            : params.category;
    try {
      await setDoc(logRef, {
        category: legacyCategory,
        action: cleanAction,
        details: `[${logCode}] ${cleanDetails}`.slice(0, 400),
        actorEmail: cleanActor,
        actorRole: params.actorRole,
        ...(cleanTarget ? { targetId: cleanTarget } : {}),
        createdAtIso: iso,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal: remains mirrored locally
    }
  }

  return localEntry;
}

export function mergeAuditLogs(
  firestoreLogs: AuditLogEntry[],
  localLogs: AuditLogEntry[]
): AuditLogEntry[] {
  const map = new Map<string, AuditLogEntry>();
  localLogs.forEach((l) => map.set(l.id, l));
  firestoreLogs.forEach((l) => {
    const local = map.get(l.id);
    // Preserve richer structured fields from local mirror when legacy cloud doc lacked them
    map.set(l.id, local ? { ...local, ...l, logCode: l.logCode || local.logCode, category: local.category || l.category } : l);
  });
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
