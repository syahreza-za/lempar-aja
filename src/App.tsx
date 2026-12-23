import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  Bell,
  Calendar,
  Check,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Link2,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  Search,
  Settings,
  Sparkles,
  Sun,
  Sunrise,
  Trash2,
  X,
} from 'lucide-react';
import {
  auth,
  db,
  getStandaloneUrl,
  handleFirestoreError,
  isEmbeddedIframe,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import type {
  CaptureItem,
  DraftCapture,
  ExtractResponse,
  SourceType,
  UserPreference,
} from './types';
import {
  buildGoogleCalendarUrl,
  downloadIcs,
  formatFriendlyDate,
  getDayDiffFromToday,
  getTodayYmd,
} from './utils/calendar';
import { CaptureBox } from './components/CaptureBox';
import { DraftCards } from './components/DraftCards';
import { EditItemDialog, type EditableItemData } from './components/EditItemDialog';
import { SettingsDialog, type ThemeMode } from './components/SettingsDialog';

type FilterTab = 'active' | 'today' | 'urgent' | 'task' | 'event' | 'bill' | 'done';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
}

const DEFAULT_PREF: UserPreference = {
  morningBriefingTime: '07:30',
  notificationsEnabled: false,
  defaultReminders: ['H-1', 'Pagi H'],
};

const KIND_LABELS: Record<string, string> = {
  event: 'Acara',
  task: 'Tugas',
  bill: 'Tagihan',
  reminder: 'Pengingat',
};

const URGENCY_LABELS: Record<string, string> = {
  urgent: 'Mendesak',
  soon: 'Segera',
  relaxed: 'Santai',
};

const URGENCY_WEIGHT: Record<string, number> = {
  urgent: 0,
  soon: 1,
  relaxed: 2,
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [showStandaloneLink, setShowStandaloneLink] = useState(false);

  const [items, setItems] = useState<CaptureItem[]>([]);
  const [preference, setPreference] = useState<UserPreference>(DEFAULT_PREF);

  const [drafts, setDrafts] = useState<DraftCapture[]>([]);
  const [draftBanner, setDraftBanner] = useState('');
  const [isExtracting, setIsExtracting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [filterTab, setFilterTab] = useState<FilterTab>('active');
  const [searchQuery, setSearchQuery] = useState('');

  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [serverAiConfigured, setServerAiConfigured] = useState(false);
  const [sessionApiKey, setSessionApiKey] = useState<string>(() => {
    try {
      return sessionStorage.getItem('lemparaja_session_ai_key') || '';
    } catch {
      return '';
    }
  });
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const stored = localStorage.getItem('lemparaja_theme');
      if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
    } catch {
      // ignore storage errors
    }
    return 'system';
  });

  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [initialVoiceMode, setInitialVoiceMode] = useState(false);
  const [externalText, setExternalText] = useState('');

  // Accessible popover="manual" toast state
  const [toastMessage, setToastMessage] = useState('');
  const toastPopoverRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    const nav = navigator as unknown as { ariaNotify?: (msg: string) => void };
    if (typeof nav.ariaNotify === 'function') {
      nav.ariaNotify(message);
    }

    const el = toastPopoverRef.current;
    if (el) {
      try {
        if (typeof el.showPopover === 'function' && !el.matches(':popover-open')) {
          el.showPopover();
        }
      } catch {
        // fallback handled by CSS/live region
      }
    }

    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      if (el && el.contains(document.activeElement)) return;
      try {
        if (el && typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
          el.hidePopover();
        }
      } catch {
        // ignore
      }
    }, 4500);
  }, []);

  // Apply theme mode to :root color-scheme
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
    try {
      localStorage.setItem('lemparaja_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Check health & embedded preview
  useEffect(() => {
    if (isEmbeddedIframe()) {
      setShowStandaloneLink(true);
    }
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => setServerAiConfigured(Boolean(d?.aiConfigured)))
      .catch(() => {});

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  // Auth & strictly scoped Firestore listeners (only attached while authenticated)
  useEffect(() => {
    let unsubCaptures: Unsubscribe | null = null;
    let unsubPref: Unsubscribe | null = null;

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      unsubCaptures?.();
      unsubPref?.();
      unsubCaptures = null;
      unsubPref = null;

      setUser(currentUser);
      setAuthReady(true);

      if (!currentUser) {
        setItems([]);
        setPreference(DEFAULT_PREF);
        return;
      }

      const capturesQuery = query(
        collection(db, 'captures'),
        where('ownerId', '==', currentUser.uid)
      );

      unsubCaptures = onSnapshot(
        capturesQuery,
        (snap) => {
          const loaded: CaptureItem[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || ''),
              title: String(data.title || ''),
              kind: data.kind || 'task',
              status: data.status || 'active',
              urgency: data.urgency || 'soon',
              date: String(data.date || ''),
              time: String(data.time || ''),
              endTime: String(data.endTime || ''),
              locationOrLink: String(data.locationOrLink || ''),
              summary: String(data.summary || ''),
              rawInput: String(data.rawInput || ''),
              sourceType: data.sourceType || 'text',
              subtasks: Array.isArray(data.subtasks) ? data.subtasks : [],
              reminderOffsets: Array.isArray(data.reminderOffsets) ? data.reminderOffsets : [],
              createdAt: data.createdAt || null,
              updatedAt: data.updatedAt || null,
            };
          });
          setItems(loaded);
        },
        (err) => {
          setAuthNotice('Gagal memuat jadwal tersimpan. Periksa koneksi atau coba muat ulang.');
          handleFirestoreError(err, OperationType.LIST, 'captures');
        }
      );

      const prefRef = doc(db, 'preferences', currentUser.uid);
      unsubPref = onSnapshot(
        prefRef,
        (snap) => {
          if (snap.exists()) {
            const data = snap.data();
            setPreference({
              morningBriefingTime: String(data.morningBriefingTime || '07:30'),
              notificationsEnabled: Boolean(data.notificationsEnabled),
              defaultReminders: Array.isArray(data.defaultReminders)
                ? data.defaultReminders
                : ['H-1', 'Pagi H'],
              updatedAt: data.updatedAt || null,
            });
          } else {
            setPreference(DEFAULT_PREF);
          }
        },
        (err) => {
          handleFirestoreError(err, OperationType.GET, `preferences/${currentUser.uid}`);
        }
      );
    });

    return () => {
      unsubCaptures?.();
      unsubPref?.();
      unsubAuth();
    };
  }, []);

  // Extract via backend API
  const handleExtract = useCallback(
    async ({ text, file, sourceType }: { text: string; file: File | null; sourceType: SourceType }) => {
      setIsExtracting(true);
      setAuthNotice('');
      try {
        const form = new FormData();
        if (text) form.append('text', text);
        if (file) form.append('file', file);
        form.append('sourceType', sourceType);
        form.append('referenceDate', getTodayYmd());
        form.append('timezone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta');
        form.append(
          'existingItems',
          JSON.stringify(
            items
              .filter((it) => it.status === 'active')
              .slice(0, 60)
              .map((it) => ({
                title: it.title,
                date: it.date,
                time: it.time,
                status: it.status,
              }))
          )
        );

        const headers: Record<string, string> = {};
        if (sessionApiKey) {
          headers['x-gemini-api-key'] = sessionApiKey;
        }

        const resp = await fetch('/api/extract', {
          method: 'POST',
          headers,
          body: form,
        });

        const data = (await resp.json()) as ExtractResponse & { error?: string };
        if (!resp.ok) {
          showToast(data.error || 'Gagal merapikan info. Coba lagi.');
          return;
        }

        const nextDrafts: DraftCapture[] = (data.items || []).map((item, idx) => ({
          ...item,
          reminderOffsets:
            item.reminderOffsets && item.reminderOffsets.length > 0
              ? item.reminderOffsets
              : preference.defaultReminders,
          tempId: `draft_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        }));

        if (nextDrafts.length === 0) {
          showToast('Belum ada jadwal atau tugas yang terdeteksi dari input itu.');
          return;
        }

        setDrafts((prev) => [...nextDrafts, ...prev]);
        setDraftBanner(data.detectedSummary);
        showToast(`${nextDrafts.length} jadwal siap dikonfirmasi!`);
      } catch {
        showToast('Tidak dapat terhubung ke layanan ekstraksi. Periksa koneksi internetmu.');
      } finally {
        setIsExtracting(false);
      }
    },
    [items, preference.defaultReminders, sessionApiKey, showToast]
  );

  // Consume Android PWA Web Share Target or URL shortcuts on launch
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'voice') {
      setInitialVoiceMode(true);
    }

    const sharedTextParam = params.get('sharedText');
    if (sharedTextParam) {
      setExternalText(sharedTextParam);
      window.history.replaceState({}, '', '/');
      handleExtract({ text: sharedTextParam, file: null, sourceType: 'share' });
      return;
    }

    if (params.get('shared') === '1' && 'caches' in window) {
      window.history.replaceState({}, '', '/');
      (async () => {
        try {
          const cache = await caches.open('lempar-aja-share-inbox');
          const metaResp = await cache.match('/shared-payload.json');
          if (!metaResp) return;
          const meta = (await metaResp.json()) as {
            text?: string;
            hasMedia?: boolean;
            mediaName?: string;
            mediaType?: string;
          };
          let sharedFile: File | null = null;
          if (meta.hasMedia) {
            const mediaResp = await cache.match('/shared-media');
            if (mediaResp) {
              const blob = await mediaResp.blob();
              sharedFile = new File([blob], meta.mediaName || 'lampiran-share', {
                type: meta.mediaType || blob.type || 'application/octet-stream',
              });
            }
          }
          await cache.delete('/shared-payload.json');
          await cache.delete('/shared-media');
          if (meta.text || sharedFile) {
            await handleExtract({
              text: meta.text || '',
              file: sharedFile,
              sourceType: 'share',
            });
          }
        } catch {
          // ignore cache errors
        }
      })();
    }
  }, [handleExtract]);

  // Proactive Web Notification reminders while app is open
  useEffect(() => {
    if (!preference.notificationsEnabled || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;

    const checkReminders = () => {
      const now = new Date();
      const today = getTodayYmd();

      for (const item of items) {
        if (item.status !== 'active' || !item.date) continue;
        if (notifiedIdsRef.current.has(item.id)) continue;

        if (item.date === today && item.time) {
          const [hh, mm] = item.time.split(':').map(Number);
          const targetMs = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
            hh,
            mm,
            0
          ).getTime();
          const diffMin = Math.round((targetMs - now.getTime()) / 60000);
          if (diffMin > 0 && diffMin <= 60) {
            notifiedIdsRef.current.add(item.id);
            new Notification(`Segera dimulai: ${item.title}`, {
              body: `Pukul ${item.time}${item.locationOrLink ? ` · ${item.locationOrLink}` : ''}`,
              icon: '/icon.svg',
            });
          }
        }
      }
    };

    checkReminders();
    const interval = window.setInterval(checkReminders, 60_000);
    return () => window.clearInterval(interval);
  }, [items, preference.notificationsEnabled]);

  // Deferred Sign-In helper
  async function ensureSignedIn(): Promise<User | null> {
    if (auth.currentUser) return auth.currentUser;
    const res = await signInWithGoogle();
    if (res.needsStandaloneBrowser) {
      setShowStandaloneLink(true);
    }
    if (res.errorMessage) {
      setAuthNotice(res.errorMessage);
    } else {
      setAuthNotice('');
    }
    return res.user;
  }

  async function persistDraft(draft: DraftCapture, currentUser: User) {
    try {
      await addDoc(collection(db, 'captures'), {
        ownerId: currentUser.uid,
        title: draft.title.slice(0, 200),
        kind: draft.kind,
        status: 'active',
        urgency: draft.urgency,
        date: draft.date || '',
        time: draft.time || '',
        endTime: draft.endTime || '',
        locationOrLink: draft.locationOrLink.slice(0, 500),
        summary: draft.summary.slice(0, 1000),
        rawInput: draft.rawInput.slice(0, 4000),
        sourceType: draft.sourceType,
        subtasks: draft.subtasks.slice(0, 30),
        reminderOffsets: draft.reminderOffsets.slice(0, 5),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'captures');
    }
  }

  async function handleSaveOneDraft(draft: DraftCapture) {
    setIsSaving(true);
    try {
      const signedIn = await ensureSignedIn();
      if (!signedIn) return;
      await persistDraft(draft, signedIn);
      setDrafts((prev) => prev.filter((d) => d.tempId !== draft.tempId));
      showToast(`"${draft.title}" tersimpan!`);
    } catch {
      showToast('Gagal menyimpan jadwal. Silakan coba lagi.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSaveAllDrafts() {
    if (drafts.length === 0) return;
    setIsSaving(true);
    try {
      const signedIn = await ensureSignedIn();
      if (!signedIn) return;
      for (const draft of drafts) {
        await persistDraft(draft, signedIn);
      }
      const count = drafts.length;
      setDrafts([]);
      showToast(`${count} jadwal berhasil disimpan!`);
    } catch {
      showToast('Sebagian jadwal gagal disimpan. Coba lagi.');
    } finally {
      setIsSaving(false);
    }
  }

  async function handleToggleDone(item: CaptureItem) {
    const nextStatus = item.status === 'done' ? 'active' : 'done';
    try {
      await updateDoc(doc(db, 'captures', item.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      showToast(nextStatus === 'done' ? `Selesai: "${item.title}"` : `Dibuka lagi: "${item.title}"`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `captures/${item.id}`);
    }
  }

  async function handleToggleSubtask(item: CaptureItem, subtaskId: string) {
    const nextSubtasks = item.subtasks.map((st) =>
      st.id === subtaskId ? { ...st, done: !st.done } : st
    );
    try {
      await updateDoc(doc(db, 'captures', item.id), {
        subtasks: nextSubtasks,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `captures/${item.id}`);
    }
  }

  async function handleDeleteItem(item: CaptureItem) {
    try {
      await deleteDoc(doc(db, 'captures', item.id));
      showToast(`"${item.title}" dihapus.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `captures/${item.id}`);
    }
  }

  async function handleSaveEdit(updated: EditableItemData) {
    if (editingDraftId) {
      setDrafts((prev) =>
        prev.map((d) => (d.tempId === editingDraftId ? { ...d, ...updated } : d))
      );
      setEditingDraftId(null);
      showToast('Draf diperbarui.');
      return;
    }

    if (editingItemId) {
      try {
        await updateDoc(doc(db, 'captures', editingItemId), {
          ...updated,
          updatedAt: serverTimestamp(),
        });
        setEditingItemId(null);
        showToast('Perubahan disimpan.');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `captures/${editingItemId}`);
      }
    }
  }

  async function handleSavePreference(next: UserPreference) {
    setPreference(next);
    const signedIn = await ensureSignedIn();
    if (!signedIn) {
      showToast('Pengaturan lokal diterapkan. Masuk dengan Google untuk sinkronisasi.');
      return;
    }
    try {
      await setDoc(doc(db, 'preferences', signedIn.uid), {
        morningBriefingTime: next.morningBriefingTime,
        notificationsEnabled: next.notificationsEnabled,
        defaultReminders: next.defaultReminders.slice(0, 5),
        updatedAt: serverTimestamp(),
      });
      showToast('Pengaturan pengingat tersimpan!');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `preferences/${signedIn.uid}`);
    }
  }

  function handleSessionApiKeyChange(nextKey: string) {
    setSessionApiKey(nextKey);
    try {
      if (nextKey) {
        sessionStorage.setItem('lemparaja_session_ai_key', nextKey);
      } else {
        sessionStorage.removeItem('lemparaja_session_ai_key');
      }
    } catch {
      // ignore
    }
  }

  // Sort items chronologically, then by urgency
  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
      const dateA = a.date || '9999-99-99';
      const dateB = b.date || '9999-99-99';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      const timeA = a.time || '99:99';
      const timeB = b.time || '99:99';
      if (timeA !== timeB) return timeA.localeCompare(timeB);
      return (URGENCY_WEIGHT[a.urgency] ?? 1) - (URGENCY_WEIGHT[b.urgency] ?? 1);
    });
  }, [items]);

  // Top 3 Morning Briefing priorities (max 3 items per conversation design!)
  const topThreeFocus = useMemo(() => {
    return sortedItems
      .filter((it) => it.status === 'active')
      .sort((a, b) => {
        const diffA = a.date ? getDayDiffFromToday(a.date) ?? 99 : 99;
        const diffB = b.date ? getDayDiffFromToday(b.date) ?? 99 : 99;
        const scoreA = (diffA <= 1 ? diffA : 10) + (URGENCY_WEIGHT[a.urgency] ?? 1) * 2;
        const scoreB = (diffB <= 1 ? diffB : 10) + (URGENCY_WEIGHT[b.urgency] ?? 1) * 2;
        return scoreA - scoreB;
      })
      .slice(0, 3);
  }, [sortedItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sortedItems.filter((item) => {
      if (filterTab === 'done') {
        if (item.status !== 'done') return false;
      } else {
        if (item.status !== 'active') return false;
        if (filterTab === 'today') {
          const diff = item.date ? getDayDiffFromToday(item.date) : null;
          if (diff === null || diff > 1) return false;
        } else if (filterTab === 'urgent') {
          if (item.urgency !== 'urgent') return false;
        } else if (filterTab === 'task' || filterTab === 'event' || filterTab === 'bill') {
          if (item.kind !== filterTab) return false;
        }
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.locationOrLink.toLowerCase().includes(q)
      );
    });
  }, [sortedItems, filterTab, searchQuery]);

  const activeCount = useMemo(
    () => items.filter((it) => it.status === 'active').length,
    [items]
  );

  const editInitial: EditableItemData | null = useMemo(() => {
    if (editingDraftId) {
      const d = drafts.find((item) => item.tempId === editingDraftId);
      if (!d) return null;
      return {
        title: d.title,
        kind: d.kind,
        urgency: d.urgency,
        date: d.date,
        time: d.time,
        endTime: d.endTime,
        locationOrLink: d.locationOrLink,
        summary: d.summary,
        subtasks: d.subtasks,
        reminderOffsets: d.reminderOffsets,
      };
    }
    if (editingItemId) {
      const it = items.find((item) => item.id === editingItemId);
      if (!it) return null;
      return {
        title: it.title,
        kind: it.kind,
        urgency: it.urgency,
        date: it.date,
        time: it.time,
        endTime: it.endTime,
        locationOrLink: it.locationOrLink,
        summary: it.summary,
        subtasks: it.subtasks,
        reminderOffsets: it.reminderOffsets,
      };
    }
    return null;
  }, [editingDraftId, editingItemId, drafts, items]);

  const standaloneUrl = getStandaloneUrl().toString();

  return (
    <div className="app-shell">
      <header className="topbar">
        <a href="/" className="brand-mark">
          <img src="/icon.svg" alt="" className="brand-logo" />
          <div>
            <h1 className="brand-title">LemparAja</h1>
            <p className="brand-sub">Lempar info mentah, biar AI yang ingat</p>
          </div>
        </a>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-icon"
            title="Ganti tema terang/gelap"
            aria-label="Ganti tema terang atau gelap"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          >
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>

          <button
            type="button"
            className="btn btn-icon"
            title="Pengaturan pengingat & aplikasi"
            aria-label="Buka pengaturan pengingat"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={17} />
          </button>

          {user ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div className="user-pill">
                {user.photoURL ? (
                  <img src={user.photoURL} alt="" className="user-avatar" />
                ) : (
                  <span className="user-avatar">
                    {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                  </span>
                )}
                <span>{user.displayName?.split(' ')[0] || 'Akun'}</span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                title="Keluar"
                aria-label="Keluar dari akun"
                onClick={async () => {
                  await signOutUser();
                  showToast('Kamu sudah keluar.');
                }}
              >
                <LogOut size={16} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!authReady}
              onClick={async () => {
                const signedIn = await ensureSignedIn();
                if (signedIn) showToast(`Halo, ${signedIn.displayName?.split(' ')[0] || 'kamu'}!`);
              }}
            >
              <LogIn size={16} />
              <span>Masuk dengan Google</span>
            </button>
          )}
        </div>
      </header>

      {(authNotice || (showStandaloneLink && !user)) && (
        <div className={`inline-banner ${authNotice ? 'error' : ''}`} role="status">
          <span>
            {authNotice ||
              'Untuk masuk dengan akun Google di tab terpisah tanpa hambatan popup, buka aplikasi di jendela browser penuh.'}
          </span>
          <a
            href={standaloneUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm btn-primary"
          >
            <ExternalLink size={14} />
            <span>Open in Browser to Sign In</span>
          </a>
        </div>
      )}

      <main className="workspace-grid">
        {/* Left column: Universal Capture Hub + Morning Briefing */}
        <div className="left-column">
          <CaptureBox
            onExtract={handleExtract}
            isExtracting={isExtracting}
            initialVoiceMode={initialVoiceMode}
            externalText={externalText}
            onExternalTextConsumed={() => setExternalText('')}
          />

          <section className="card briefing-card" aria-labelledby="briefing-heading">
            <div className="briefing-top">
              <h2 id="briefing-heading" className="briefing-title">
                <Sunrise size={18} color="var(--brand)" />
                <span>3 Fokus Terpenting</span>
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSettingsOpen(true)}
              >
                <Bell size={13} />
                <span>Pagi {preference.morningBriefingTime}</span>
              </button>
            </div>

            {topThreeFocus.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--muted)' }}>
                {user
                  ? 'Santai! Belum ada jadwal mendesak. Lempar info baru di kotak atas kapan saja.'
                  : 'Coba lempar satu teks, screenshot, atau rekaman suara di kotak atas — hasil rapi langsung muncul tanpa formulir panjang.'}
              </p>
            ) : (
              <ul className="briefing-list">
                {topThreeFocus.map((item) => (
                  <li key={item.id} className="briefing-item">
                    <div className="briefing-item-main">
                      <button
                        type="button"
                        className="check-btn"
                        aria-label={`Tandai selesai: ${item.title}`}
                        onClick={() => handleToggleDone(item)}
                      />
                      <div style={{ minWidth: 0 }}>
                        <p className="briefing-item-title">{item.title}</p>
                        <div className="briefing-item-meta">
                          {formatFriendlyDate(item.date)}
                          {item.time ? ` · ${item.time}` : ''}
                        </div>
                      </div>
                    </div>
                    <a
                      href={buildGoogleCalendarUrl(item)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-ghost btn-icon"
                      title="Tambahkan ke Google Calendar"
                      aria-label={`Tambah ${item.title} ke Google Calendar`}
                    >
                      <Calendar size={15} />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Right column: Draft Confirmation Cards + Saved Agenda */}
        <div>
          <DraftCards
            drafts={drafts}
            summaryBanner={draftBanner}
            isSaving={isSaving}
            onSaveOne={handleSaveOneDraft}
            onSaveAll={handleSaveAllDrafts}
            onEditDraft={(draft) => setEditingDraftId(draft.tempId)}
            onDiscardDraft={(id) => setDrafts((prev) => prev.filter((d) => d.tempId !== id))}
            onDiscardAll={() => setDrafts([])}
          />

          <section aria-labelledby="agenda-heading">
            <div className="agenda-header">
              <h2 id="agenda-heading" className="agenda-title">
                Agenda & Ingatan ({activeCount})
              </h2>
              {activeCount > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    const activeItems = sortedItems.filter((it) => it.status === 'active');
                    downloadIcs(activeItems, 'lempar-aja-semua-jadwal.ics');
                    showToast('File kalender (.ics) diunduh!');
                  }}
                >
                  <Download size={14} />
                  <span>Ekspor Semua (.ics)</span>
                </button>
              )}
            </div>

            <div className="filter-bar" role="tablist" aria-label="Filter jadwal">
              {(
                [
                  ['active', 'Semua Aktif'],
                  ['today', 'Hari Ini & Besok'],
                  ['urgent', 'Mendesak'],
                  ['task', 'Tugas'],
                  ['event', 'Acara'],
                  ['bill', 'Tagihan'],
                  ['done', 'Selesai'],
                ] as [FilterTab, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={filterTab === key}
                  className={`filter-pill ${filterTab === key ? 'active' : ''}`}
                  onClick={() => setFilterTab(key)}
                >
                  {label}
                </button>
              ))}
            </div>

            {items.length > 0 && (
              <div className="search-row">
                <Search size={16} className="search-icon" />
                <label htmlFor="agenda-search" className="visually-hidden">
                  Cari jadwal atau tugas
                </label>
                <input
                  id="agenda-search"
                  type="search"
                  className="search-input"
                  placeholder="Cari judul, lokasi, atau catatan..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            )}

            {filteredItems.length === 0 ? (
              <div className="card empty-state">
                <Sparkles size={28} color="var(--brand)" />
                <h3>
                  {!user
                    ? 'Semua jadwalmu tersinkron antar HP & laptop'
                    : searchQuery
                      ? 'Tidak ada hasil yang cocok'
                      : 'Belum ada jadwal di kategori ini'}
                </h3>
                <p>
                  {!user
                    ? 'Lempar teks, screenshot, atau suara di sebelah kiri untuk mencoba sekarang. Saat kamu klik Simpan, kamu cukup masuk dengan Google sekali saja.'
                    : 'Cukup lempar info mentah apa saja di kotak tangkap — tidak perlu mengetik formulir manual lagi.'}
                </p>
              </div>
            ) : (
              <div className="items-list">
                {filteredItems.map((item) => {
                  const isUrl = /^https?:\/\//i.test(item.locationOrLink);
                  const doneSubtasks = item.subtasks.filter((s) => s.done).length;
                  return (
                    <article
                      key={item.id}
                      className={`card item-card ${item.status === 'done' ? 'done' : ''}`}
                    >
                      <div className="item-top">
                        <button
                          type="button"
                          className={`check-btn ${item.status === 'done' ? 'checked' : ''}`}
                          aria-label={
                            item.status === 'done'
                              ? `Buka kembali ${item.title}`
                              : `Tandai selesai ${item.title}`
                          }
                          onClick={() => handleToggleDone(item)}
                        >
                          {item.status === 'done' && <Check size={14} strokeWidth={3} />}
                        </button>

                        <div className="item-body">
                          <div className="item-title-row">
                            <h3 className="item-title">{item.title}</h3>
                            <span className={`badge badge-${item.urgency}`}>
                              {URGENCY_LABELS[item.urgency] || item.urgency}
                            </span>
                          </div>

                          {item.summary && <p className="item-summary">{item.summary}</p>}

                          <div className="meta-row">
                            <span className="badge">{KIND_LABELS[item.kind] || item.kind}</span>
                            <span className="badge">
                              <Calendar size={13} />
                              {formatFriendlyDate(item.date)}
                            </span>
                            {item.time && (
                              <span className="badge">
                                <Clock size={13} />
                                {item.time}
                                {item.endTime ? `–${item.endTime}` : ''}
                              </span>
                            )}
                            {item.locationOrLink &&
                              (isUrl ? (
                                <a
                                  href={item.locationOrLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="badge badge-link"
                                >
                                  <Link2 size={13} />
                                  <span>{item.locationOrLink.replace(/^https?:\/\//i, '')}</span>
                                </a>
                              ) : (
                                <span className="badge">
                                  <MapPin size={13} />
                                  <span>{item.locationOrLink}</span>
                                </span>
                              ))}
                            {item.reminderOffsets.length > 0 && (
                              <span className="badge">
                                <Bell size={13} />
                                {item.reminderOffsets.join(', ')}
                              </span>
                            )}
                          </div>

                          {item.subtasks.length > 0 && (
                            <div className="subtasks-box">
                              <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--muted)' }}>
                                Langkah ({doneSubtasks}/{item.subtasks.length})
                              </div>
                              {item.subtasks.map((st) => (
                                <label key={st.id} className={`subtask-row ${st.done ? 'done' : ''}`}>
                                  <input
                                    type="checkbox"
                                    checked={st.done}
                                    onChange={() => handleToggleSubtask(item, st.id)}
                                  />
                                  <span>{st.title}</span>
                                </label>
                              ))}
                            </div>
                          )}

                          <div className="card-actions">
                            <div className="card-actions-group">
                              <a
                                href={buildGoogleCalendarUrl(item)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn btn-soft btn-sm"
                              >
                                <ExternalLink size={13} />
                                <span>Google Calendar</span>
                              </a>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  downloadIcs([item], `${item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'jadwal'}.ics`);
                                  showToast('File .ics diunduh!');
                                }}
                              >
                                <Download size={13} />
                                <span>.ics</span>
                              </button>
                            </div>

                            <div className="card-actions-group">
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                aria-label={`Edit ${item.title}`}
                                onClick={() => setEditingItemId(item.id)}
                              >
                                <Edit3 size={14} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                aria-label={`Hapus ${item.title}`}
                                onClick={() => handleDeleteItem(item)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>

      <EditItemDialog
        open={Boolean(editInitial)}
        heading={editingDraftId ? 'Edit Draf Sebelum Simpan' : 'Edit Jadwal'}
        initial={editInitial}
        onSave={handleSaveEdit}
        onClose={() => {
          setEditingDraftId(null);
          setEditingItemId(null);
        }}
      />

      <SettingsDialog
        open={settingsOpen}
        preference={preference}
        theme={theme}
        serverAiConfigured={serverAiConfigured}
        sessionApiKey={sessionApiKey}
        canInstallPwa={Boolean(installPrompt)}
        onSavePreference={handleSavePreference}
        onThemeChange={setTheme}
        onSessionApiKeyChange={handleSessionApiKeyChange}
        onInstallPwa={async () => {
          if (!installPrompt) return;
          await installPrompt.prompt();
          setInstallPrompt(null);
        }}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Accessible popover="manual" toast + ARIA live region fallback */}
      <div role="region" aria-label="Notifikasi" className="toast-region">
        <div
          id="lemparaja-toast"
          ref={toastPopoverRef}
          className="toast-popover"
          {...({ popover: 'manual' } as Record<string, string>)}
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            style={{ width: 28, height: 28, padding: 4 }}
            aria-label="Tutup notifikasi"
            {...({ popovertarget: 'lemparaja-toast', popovertargetaction: 'hide' } as Record<
              string,
              string
            >)}
            onClick={() => {
              try {
                toastPopoverRef.current?.hidePopover?.();
              } catch {
                // ignore
              }
            }}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <p className="visually-hidden">Pengumuman status</p>
      <div className="visually-hidden" aria-live="polite">
        {toastMessage}
      </div>
    </div>
  );
}
