import { useEffect, useRef, useState } from 'react';
import { Bell, Download, KeyRound, Smartphone, X } from 'lucide-react';
import type { UserPreference } from '../types';

export type ThemeMode = 'system' | 'light' | 'dark';

interface SettingsDialogProps {
  open: boolean;
  preference: UserPreference;
  theme: ThemeMode;
  serverAiConfigured: boolean;
  sessionApiKey: string;
  canInstallPwa: boolean;
  onSavePreference: (next: UserPreference) => Promise<void>;
  onThemeChange: (mode: ThemeMode) => void;
  onSessionApiKeyChange: (key: string) => void;
  onInstallPwa: () => void;
  onClose: () => void;
}

const REMINDER_PRESETS = ['H-2', 'H-1', 'Pagi H', '1 jam sebelum'];

export function SettingsDialog({
  open,
  preference,
  theme,
  serverAiConfigured,
  sessionApiKey,
  canInstallPwa,
  onSavePreference,
  onThemeChange,
  onSessionApiKeyChange,
  onInstallPwa,
  onClose,
}: SettingsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [morningTime, setMorningTime] = useState(preference.morningBriefingTime);
  const [notifEnabled, setNotifEnabled] = useState(preference.notificationsEnabled);
  const [defaultReminders, setDefaultReminders] = useState<string[]>(preference.defaultReminders);
  const [keyInput, setKeyInput] = useState(sessionApiKey);
  const [notifHint, setNotifHint] = useState('');

  useEffect(() => {
    setMorningTime(preference.morningBriefingTime);
    setNotifEnabled(preference.notificationsEnabled);
    setDefaultReminders(preference.defaultReminders);
  }, [preference]);

  useEffect(() => {
    setKeyInput(sessionApiKey);
  }, [sessionApiKey]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  function isPointerOutside(e: React.PointerEvent<HTMLDialogElement>): boolean {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  }

  async function handleToggleNotif(checked: boolean) {
    setNotifHint('');
    if (!checked) {
      setNotifEnabled(false);
      return;
    }
    if (!('Notification' in window)) {
      setNotifHint('Browser ini belum mendukung notifikasi.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotifEnabled(true);
      setNotifHint('Notifikasi pengingat aktif di perangkat ini.');
    } else {
      setNotifEnabled(false);
      setNotifHint('Izin notifikasi ditolak di pengaturan browser.');
    }
  }

  function toggleReminder(label: string) {
    setDefaultReminders((prev) => {
      if (prev.includes(label)) return prev.filter((v) => v !== label);
      if (prev.length >= 5) return prev;
      return [...prev, label];
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSessionApiKeyChange(keyInput.trim());
    await onSavePreference({
      morningBriefingTime: morningTime || '07:30',
      notificationsEnabled: notifEnabled,
      defaultReminders: defaultReminders.length > 0 ? defaultReminders : ['H-1', 'Pagi H'],
    });
    dialogRef.current?.close();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="settings-dialog-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      onPointerDown={(e) => {
        if (!('closedBy' in HTMLDialogElement.prototype)) {
          pressedOutsideRef.current = isPointerOutside(e);
        }
      }}
      onPointerUp={(e) => {
        if (!('closedBy' in HTMLDialogElement.prototype)) {
          if (pressedOutsideRef.current && isPointerOutside(e)) {
            dialogRef.current?.close();
          }
          pressedOutsideRef.current = false;
        }
      }}
    >
      <div className="dialog-head">
        <h1 id="settings-dialog-title">Pengaturan Pengingat & Aplikasi</h1>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Tutup pengaturan"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="dialog-body">
          <div className="field">
            <label htmlFor="pref-morning-time">Jam Ringkasan Pagi Otomatis</label>
            <input
              id="pref-morning-time"
              type="time"
              value={morningTime}
              onChange={(e) => setMorningTime(e.target.value)}
            />
          </div>

          <div className="field">
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', color: 'var(--text)' }}>
              <input
                type="checkbox"
                checked={notifEnabled}
                onChange={(e) => handleToggleNotif(e.target.checked)}
              />
              <Bell size={15} />
              <span>Aktifkan notifikasi pengingat proaktif di browser</span>
            </label>
            {notifHint && (
              <span style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>{notifHint}</span>
            )}
          </div>

          <div className="field">
            <label>Pengingat Bawaan untuk Jadwal Baru</label>
            <div className="chip-toggle-row">
              {REMINDER_PRESETS.map((preset) => {
                const selected = defaultReminders.includes(preset);
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`chip-toggle ${selected ? 'selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => toggleReminder(preset)}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field">
            <label>Tema Tampilan</label>
            <div className="chip-toggle-row">
              {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`chip-toggle ${theme === mode ? 'selected' : ''}`}
                  aria-pressed={theme === mode}
                  onClick={() => onThemeChange(mode)}
                >
                  {mode === 'system' ? 'Ikuti Sistem' : mode === 'light' ? 'Terang' : 'Gelap'}
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              padding: 13,
              borderRadius: 12,
              background: 'var(--bg)',
              border: '1px solid var(--border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: '0.86rem' }}>
              <KeyRound size={15} />
              <span>Ekstraksi AI Multimodal (Gambar, PDF & Suara)</span>
            </div>
            {serverAiConfigured ? (
              <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--relaxed)' }}>
                AI multimodal sudah aktif sepenuhnya di layanan ini.
              </p>
            ) : (
              <>
                <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--muted)' }}>
                  Teks berbahasa Indonesia tetap diekstrak otomatis. Untuk membaca screenshot poster, PDF, dan rekaman suara dengan Gemini AI, masukkan Gemini API Key sesi sementara (hanya disimpan di sesi tab browser ini):
                </p>
                <input
                  type="password"
                  placeholder="AIza... (opsional)"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  autoComplete="off"
                />
              </>
            )}
          </div>

          <div
            style={{
              padding: 13,
              borderRadius: 12,
              background: 'var(--brand-soft)',
              border: '1px solid color-mix(in srgb, var(--brand) 25%, transparent)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: '0.86rem' }}>
              <Smartphone size={15} />
              <span>Pasang di HP (Support Menu Share Android)</span>
            </div>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text)' }}>
              Setelah dipasang ke layar utama HP, kamu bisa tekan <strong>Share</strong> dari WhatsApp, galeri screenshot, atau PDF lalu langsung pilih <strong>LemparAja</strong> tanpa perlu copy-paste.
            </p>
            {canInstallPwa && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ alignSelf: 'flex-start' }}
                onClick={onInstallPwa}
              >
                <Download size={14} />
                <span>Pasang LemparAja ke Layar Utama</span>
              </button>
            )}
          </div>
        </div>

        <div className="dialog-foot">
          <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
            Tutup
          </button>
          <button type="submit" className="btn btn-primary">
            Simpan Pengaturan
          </button>
        </div>
      </form>
    </dialog>
  );
}
