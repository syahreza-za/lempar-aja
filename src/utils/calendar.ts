import type { CaptureItem, DraftCapture } from '../types';

type CalendarLike = Pick<
  CaptureItem | DraftCapture,
  'title' | 'date' | 'time' | 'endTime' | 'locationOrLink' | 'summary' | 'subtasks' | 'reminderOffsets'
>;

export function getTodayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(ymd: string): Date | null {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(ymd)) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function getDayDiffFromToday(ymd: string): number | null {
  const target = parseLocalDate(ymd);
  const today = parseLocalDate(getTodayYmd());
  if (!target || !today) return null;
  return Math.round((target.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

export function formatFriendlyDate(ymd: string): string {
  if (!ymd) return 'Tanpa tanggal';
  const target = parseLocalDate(ymd);
  if (!target) return ymd;

  const diff = getDayDiffFromToday(ymd);
  const formatted = new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(target);

  if (diff === 0) return `Hari ini · ${formatted}`;
  if (diff === 1) return `Besok · ${formatted}`;
  if (diff === 2) return `Lusa · ${formatted}`;
  if (diff !== null && diff < 0) return `Terlewat ${Math.abs(diff)}h · ${formatted}`;
  if (diff !== null && diff <= 7) return `${diff} hari lagi · ${formatted}`;
  return formatted;
}

function addMinutesToHhMm(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (h * 60 + m + mins) % (24 * 60);
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return `${String(nh).padStart(2, '0')}${String(nm).padStart(2, '0')}00`;
}

function formatGoogleDates(date: string, time: string, endTime: string): string {
  const effectiveDate = date || getTodayYmd();
  const ymdCompact = effectiveDate.replaceAll('-', '');

  if (!time) {
    // All-day event: end date is exclusive (next day)
    const start = parseLocalDate(effectiveDate) || new Date();
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    const nextCompact = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`;
    return `${ymdCompact}/${nextCompact}`;
  }

  const startCompact = `${ymdCompact}T${time.replace(':', '')}00`;
  const endCompact = endTime
    ? `${ymdCompact}T${endTime.replace(':', '')}00`
    : `${ymdCompact}T${addMinutesToHhMm(time, 60)}`;
  return `${startCompact}/${endCompact}`;
}

function buildDetailsText(item: CalendarLike): string {
  const lines: string[] = [];
  if (item.summary) lines.push(item.summary);
  if (item.subtasks && item.subtasks.length > 0) {
    lines.push('', 'Langkah-langkah:');
    for (const st of item.subtasks) {
      lines.push(`${st.done ? '[x]' : '[ ]'} ${st.title}`);
    }
  }
  if (item.locationOrLink && /^https?:\/\//i.test(item.locationOrLink)) {
    lines.push('', `Tautan: ${item.locationOrLink}`);
  }
  lines.push('', 'Ditangkap dengan LemparAja');
  return lines.join('\n');
}

export function buildGoogleCalendarUrl(item: CalendarLike): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: item.title,
    dates: formatGoogleDates(item.date, item.time, item.endTime),
    details: buildDetailsText(item),
  });
  if (item.locationOrLink) {
    params.set('location', item.locationOrLink);
  }
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcs(text: string): string {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function buildIcsContent(items: CalendarLike[]): string {
  const nowStamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//LemparAja//Universal Capture Hub//ID',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];

  items.forEach((item, idx) => {
    const effectiveDate = item.date || getTodayYmd();
    const ymdCompact = effectiveDate.replaceAll('-', '');
    const uid = `lemparaja-${Date.now()}-${idx}@lemparaja.app`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${nowStamp}`);

    if (!item.time) {
      const start = parseLocalDate(effectiveDate) || new Date();
      const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
      const nextCompact = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, '0')}${String(next.getDate()).padStart(2, '0')}`;
      lines.push(`DTSTART;VALUE=DATE:${ymdCompact}`);
      lines.push(`DTEND;VALUE=DATE:${nextCompact}`);
    } else {
      const startCompact = `${ymdCompact}T${item.time.replace(':', '')}00`;
      const endCompact = item.endTime
        ? `${ymdCompact}T${item.endTime.replace(':', '')}00`
        : `${ymdCompact}T${addMinutesToHhMm(item.time, 60)}`;
      lines.push(`DTSTART:${startCompact}`);
      lines.push(`DTEND:${endCompact}`);
    }

    lines.push(`SUMMARY:${escapeIcs(item.title)}`);
    lines.push(`DESCRIPTION:${escapeIcs(buildDetailsText(item))}`);
    if (item.locationOrLink) {
      lines.push(`LOCATION:${escapeIcs(item.locationOrLink)}`);
    }

    // Proactive alarms: H-1 and 1 hour before
    lines.push('BEGIN:VALARM');
    lines.push('TRIGGER:-P1D');
    lines.push('ACTION:DISPLAY');
    lines.push(`DESCRIPTION:Besok: ${escapeIcs(item.title)}`);
    lines.push('END:VALARM');

    if (item.time) {
      lines.push('BEGIN:VALARM');
      lines.push('TRIGGER:-PT1H');
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:1 jam lagi: ${escapeIcs(item.title)}`);
      lines.push('END:VALARM');
    }

    lines.push('END:VEVENT');
  });

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function downloadIcs(items: CalendarLike[], filename = 'lempar-aja-jadwal.ics'): void {
  const content = buildIcsContent(items);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
