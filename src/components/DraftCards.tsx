import {
  AlertTriangle,
  Bell,
  Calendar,
  Check,
  Clock,
  Edit3,
  ExternalLink,
  Link2,
  MapPin,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { DraftCapture } from '../types';
import { buildGoogleCalendarUrl, formatFriendlyDate } from '../utils/calendar';

interface DraftCardsProps {
  drafts: DraftCapture[];
  summaryBanner: string;
  isSaving: boolean;
  onSaveOne: (draft: DraftCapture) => Promise<void>;
  onSaveAll: () => Promise<void>;
  onEditDraft: (draft: DraftCapture) => void;
  onDiscardDraft: (tempId: string) => void;
  onDiscardAll: () => void;
}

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

export function DraftCards({
  drafts,
  summaryBanner,
  isSaving,
  onSaveOne,
  onSaveAll,
  onEditDraft,
  onDiscardDraft,
  onDiscardAll,
}: DraftCardsProps) {
  if (drafts.length === 0) return null;

  return (
    <section className="draft-section" aria-label="Kartu konfirmasi hasil ekstraksi AI">
      <div className="draft-banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.86rem', fontWeight: 600 }}>
          <Sparkles size={16} color="var(--brand)" />
          <span>{summaryBanner || `${drafts.length} jadwal siap disimpan — cukup 1 klik!`}</span>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {drafts.length > 1 && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isSaving}
              onClick={onSaveAll}
            >
              <Check size={14} />
              <span>Simpan Semua ({drafts.length})</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={isSaving}
            onClick={onDiscardAll}
          >
            Bersihkan
          </button>
        </div>
      </div>

      {drafts.map((draft) => {
        const isUrl = /^https?:\/\//i.test(draft.locationOrLink);
        return (
          <article key={draft.tempId} className="card draft-card">
            <div className="item-title-row">
              <h3 className="item-title">{draft.title}</h3>
              <span className={`badge badge-${draft.urgency}`}>
                {URGENCY_LABELS[draft.urgency] || draft.urgency}
              </span>
            </div>

            {draft.summary && <p className="item-summary">{draft.summary}</p>}

            <div className="meta-row">
              <span className="badge">{KIND_LABELS[draft.kind] || draft.kind}</span>
              <span className="badge">
                <Calendar size={13} />
                {formatFriendlyDate(draft.date)}
              </span>
              {draft.time && (
                <span className="badge">
                  <Clock size={13} />
                  {draft.time}
                  {draft.endTime ? `–${draft.endTime}` : ''}
                </span>
              )}
              {draft.locationOrLink && (
                <span className="badge">
                  {isUrl ? <Link2 size={13} /> : <MapPin size={13} />}
                  <span style={{ maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {draft.locationOrLink}
                  </span>
                </span>
              )}
              {draft.reminderOffsets.length > 0 && (
                <span className="badge">
                  <Bell size={13} />
                  {draft.reminderOffsets.join(', ')}
                </span>
              )}
            </div>

            {draft.subtasks.length > 0 && (
              <div className="subtasks-box">
                <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>
                  Pecahan langkah ({draft.subtasks.length}):
                </div>
                {draft.subtasks.map((st) => (
                  <div key={st.id} className="subtask-row">
                    <span>• {st.title}</span>
                  </div>
                ))}
              </div>
            )}

            {draft.warnings.map((w, idx) => (
              <div key={idx} className={`warning-box ${w.type === 'conflict' ? 'conflict' : ''}`}>
                <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                <span>{w.message}</span>
              </div>
            ))}

            <div className="card-actions">
              <div className="card-actions-group">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={isSaving}
                  onClick={() => onSaveOne(draft)}
                >
                  <Check size={14} />
                  <span>Simpan</span>
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isSaving}
                  onClick={() => onEditDraft(draft)}
                >
                  <Edit3 size={14} />
                  <span>Edit</span>
                </button>
                <a
                  href={buildGoogleCalendarUrl(draft)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-soft btn-sm"
                >
                  <ExternalLink size={13} />
                  <span>Google Calendar</span>
                </a>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label={`Buang draf ${draft.title}`}
                disabled={isSaving}
                onClick={() => onDiscardDraft(draft.tempId)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
