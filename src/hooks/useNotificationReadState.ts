import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppNotification } from '../types';

const SEEN_STORAGE_PREFIX = 'fp_seen_notifs_';
const DISMISSED_STORAGE_PREFIX = 'fp_dismissed_notifs_';
const MAX_STORED_IDS = 300;

function readIdList(storageKey: string): string[] {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeIdList(storageKey: string, ids: string[]) {
  try {
    const trimmed = ids.slice(-MAX_STORED_IDS);
    window.localStorage.setItem(storageKey, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or private browsing failures
  }
}

export function useNotificationReadState(
  userEmail: string,
  notifications: AppNotification[]
) {
  const normalizedEmail = (userEmail || 'guest').trim().toLowerCase();
  const seenKey = `${SEEN_STORAGE_PREFIX}${normalizedEmail}`;
  const dismissedKey = `${DISMISSED_STORAGE_PREFIX}${normalizedEmail}`;

  const [seenIds, setSeenIds] = useState<string[]>(() => readIdList(seenKey));
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => readIdList(dismissedKey));

  useEffect(() => {
    setSeenIds(readIdList(seenKey));
    setDismissedIds(readIdList(dismissedKey));
  }, [seenKey, dismissedKey]);

  const seenSet = useMemo(() => new Set(seenIds), [seenIds]);
  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);

  const visibleNotifications = useMemo(
    () => notifications.filter((n) => !dismissedSet.has(n.id)),
    [notifications, dismissedSet]
  );

  const unreadCount = useMemo(
    () =>
      visibleNotifications.reduce(
        (count, n) => (seenSet.has(n.id) ? count : count + 1),
        0
      ),
    [visibleNotifications, seenSet]
  );

  const isUnread = useCallback((id: string) => !seenSet.has(id), [seenSet]);

  const markAllAsRead = useCallback(() => {
    if (visibleNotifications.length === 0) return;
    setSeenIds((prev) => {
      const nextSet = new Set(prev);
      let changed = false;
      for (const n of visibleNotifications) {
        if (!nextSet.has(n.id)) {
          nextSet.add(n.id);
          changed = true;
        }
      }
      if (!changed) return prev;
      const merged = Array.from(nextSet).slice(-MAX_STORED_IDS);
      writeIdList(seenKey, merged);
      return merged;
    });
  }, [visibleNotifications, seenKey]);

  const markOneAsRead = useCallback(
    (id: string) => {
      setSeenIds((prev) => {
        if (prev.includes(id)) return prev;
        const merged = [...prev, id].slice(-MAX_STORED_IDS);
        writeIdList(seenKey, merged);
        return merged;
      });
    },
    [seenKey]
  );

  const dismissOne = useCallback(
    (id: string) => {
      setDismissedIds((prev) => {
        if (prev.includes(id)) return prev;
        const merged = [...prev, id].slice(-MAX_STORED_IDS);
        writeIdList(dismissedKey, merged);
        return merged;
      });
    },
    [dismissedKey]
  );

  const dismissMany = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      setDismissedIds((prev) => {
        const nextSet = new Set(prev);
        let changed = false;
        for (const id of ids) {
          if (!nextSet.has(id)) {
            nextSet.add(id);
            changed = true;
          }
        }
        if (!changed) return prev;
        const merged = Array.from(nextSet).slice(-MAX_STORED_IDS);
        writeIdList(dismissedKey, merged);
        return merged;
      });
    },
    [dismissedKey]
  );

  const clearIds = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const removeSet = new Set(ids);
      setSeenIds((prev) => {
        const filtered = prev.filter((id) => !removeSet.has(id));
        if (filtered.length === prev.length) return prev;
        writeIdList(seenKey, filtered);
        return filtered;
      });
      setDismissedIds((prev) => {
        const filtered = prev.filter((id) => !removeSet.has(id));
        if (filtered.length === prev.length) return prev;
        writeIdList(dismissedKey, filtered);
        return filtered;
      });
    },
    [seenKey, dismissedKey]
  );

  return {
    visibleNotifications,
    unreadCount,
    isUnread,
    markAllAsRead,
    markOneAsRead,
    dismissOne,
    dismissMany,
    clearIds,
  };
}
