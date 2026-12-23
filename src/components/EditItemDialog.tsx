import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { CaptureKind, CaptureUrgency, Subtask } from '../types';

export interface EditableItemData {
  title: string;
  kind: CaptureKind;
  urgency: CaptureUrgency;
  date: string;
  time: string;
  endTime: string;
  locationOrLink: string;
  summary: string;
  subtasks: Subtask[];
  reminderOffsets: string[];
}

interface EditItemDialogProps {
  open: boolean;
  heading: string;
  initial: EditableItemData | null;
  onSave: (updated: EditableItemData) => void;
  onClose: () => void;
}

const REMINDER_PRESETS = ['H-2', 'H-1', 'Pagi H', '1 jam sebelum', '15 menit sebelum'];

export function EditItemDialog({
  open,
  heading,
  initial,
  onSave,
  onClose,
}: EditItemDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<CaptureKind>('task');
  const [urgency, setUrgency] = useState<CaptureUrgency>('soon');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [locationOrLink, setLocationOrLink] = useState('');
  const [summary, setSummary] = useState('');
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [reminderOffsets, setReminderOffsets] = useState<string[]>(['H-1', 'Pagi H']);

  useEffect(() => {
    if (initial) {
      setTitle(initial.title);
      setKind(initial.kind);
      setUrgency(initial.urgency);
      setDate(initial.date);
      setTime(initial.time);
      setEndTime(initial.endTime);
      setLocationOrLink(initial.locationOrLink);
      setSummary(initial.summary);
      setSubtasks(initial.subtasks || []);
      setReminderOffsets(initial.reminderOffsets || ['H-1', 'Pagi H']);
      setNewSubtask('');
    }
  }, [initial]);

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

  function toggleReminder(label: string) {
    setReminderOffsets((prev) => {
      if (prev.includes(label)) {
        return prev.filter((item) => item !== label);
      }
      if (prev.length >= 5) return prev;
      return [...prev, label];
    });
  }

  function handleAddSubtask() {
    const trimmed = newSubtask.trim().slice(0, 200);
    if (!trimmed || subtasks.length >= 30) return;
    setSubtasks((prev) => [
      ...prev,
      { id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`, title: trimmed, done: false },
    ]);
    setNewSubtask('');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    onSave({
      title: title.trim().slice(0, 200),
      kind,
      urgency,
      date: date.trim(),
      time: time.trim(),
      endTime: endTime.trim(),
      locationOrLink: locationOrLink.trim().slice(0, 500),
      summary: summary.trim().slice(0, 1000),
      subtasks,
      reminderOffsets,
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="edit-dialog-title"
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
        <h1 id="edit-dialog-title">{heading}</h1>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Tutup dialog"
          onClick={() => dialogRef.current?.close()}
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit}>
        <div className="dialog-body">
          <div className="field">
            <label htmlFor="edit-title">Judul</label>
            <input
              id="edit-title"
              type="text"
              required
              maxLength={200}
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="field-row">
            <div className="field">
              <label htmlFor="edit-kind">Kategori</label>
              <select
                id="edit-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as CaptureKind)}
              >
                <option value="task">Tugas</option>
                <option value="event">Acara / Rapat</option>
                <option value="bill">Tagihan</option>
                <option value="reminder">Pengingat</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="edit-urgency">Urgensi</label>
              <select
                id="edit-urgency"
                value={urgency}
                onChange={(e) => setUrgency(e.target.value as CaptureUrgency)}
              >
                <option value="urgent">Mendesak</option>
                <option value="soon">Segera</option>
                <option value="relaxed">Santai</option>
              </select>
            </div>
          </div>

          <div className="field-row">
            <div className="field">
              <label htmlFor="edit-date">Tanggal</label>
              <input
                id="edit-date"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>

            <div className="field-row" style={{ gap: 8 }}>
              <div className="field">
                <label htmlFor="edit-time">Jam Mulai</label>
                <input
                  id="edit-time"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="edit-endtime">Selesai</label>
                <input
                  id="edit-endtime"
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="field">
            <label htmlFor="edit-location">Lokasi atau Tautan (Zoom, Drive, Alamat)</label>
            <input
              id="edit-location"
              type="text"
              maxLength={500}
              placeholder="https://... atau Ruang 204"
              value={locationOrLink}
              onChange={(e) => setLocationOrLink(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="edit-summary">Ringkasan</label>
            <textarea
              id="edit-summary"
              rows={2}
              maxLength={1000}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Pengingat Proaktif</label>
            <div className="chip-toggle-row">
              {REMINDER_PRESETS.map((preset) => {
                const selected = reminderOffsets.includes(preset);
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
            <label htmlFor="new-subtask-input">Sub-tugas / Langkah</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                id="new-subtask-input"
                type="text"
                maxLength={200}
                placeholder="Tambah langkah kecil..."
                style={{ flex: 1 }}
                value={newSubtask}
                onChange={(e) => setNewSubtask(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (!e.nativeEvent.isComposing && e.keyCode !== 229) {
                      handleAddSubtask();
                    }
                  }
                }}
              />
              <button type="button" className="btn btn-sm" onClick={handleAddSubtask}>
                <Plus size={15} />
                <span>Tambah</span>
              </button>
            </div>
            {subtasks.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
                {subtasks.map((st) => (
                  <div
                    key={st.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '6px 10px',
                      borderRadius: 9,
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      fontSize: '0.84rem',
                    }}
                  >
                    <span>{st.title}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Hapus langkah ${st.title}`}
                      onClick={() => setSubtasks((prev) => prev.filter((item) => item.id !== st.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="dialog-foot">
          <button
            type="button"
            className="btn"
            onClick={() => dialogRef.current?.close()}
          >
            Batal
          </button>
          <button type="submit" className="btn btn-primary">
            Simpan Perubahan
          </button>
        </div>
      </form>
    </dialog>
  );
}
