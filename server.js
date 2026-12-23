import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

app.use(express.json({ limit: '15mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB max for screenshots, PDFs, or voice notes
  },
});

const EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    detectedSummary: {
      type: 'string',
      description: 'Brief 1-sentence Indonesian summary of what was captured from the raw input.',
    },
    items: {
      type: 'array',
      description: 'List of structured tasks, events, bills, or reminders extracted from the input.',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short, actionable Indonesian title (max 120 chars).',
          },
          kind: {
            type: 'string',
            enum: ['event', 'task', 'bill', 'reminder'],
          },
          urgency: {
            type: 'string',
            enum: ['urgent', 'soon', 'relaxed'],
          },
          date: {
            type: 'string',
            description: 'Resolved calendar date in YYYY-MM-DD format, or empty string if no date implied.',
          },
          time: {
            type: 'string',
            description: 'Start time in 24-hour HH:MM format, or empty string if unspecified.',
          },
          endTime: {
            type: 'string',
            description: 'Optional end time in 24-hour HH:MM format, or empty string.',
          },
          locationOrLink: {
            type: 'string',
            description: 'Meeting link, URL, Drive link, or physical place mentioned, else empty string.',
          },
          summary: {
            type: 'string',
            description: 'Clean 1-2 sentence Indonesian context stripped of chat pleasantries.',
          },
          subtasks: {
            type: 'array',
            description: 'If this is a multi-step assignment or event preparation, break into 2-5 concrete short steps.',
            items: { type: 'string' },
          },
          reminderOffsets: {
            type: 'array',
            description: 'Suggested proactive reminder timings such as "H-2", "H-1", "Pagi H", or "1 jam sebelum".',
            items: { type: 'string' },
          },
        },
        required: [
          'title',
          'kind',
          'urgency',
          'date',
          'time',
          'endTime',
          'locationOrLink',
          'summary',
          'subtasks',
          'reminderOffsets',
        ],
      },
    },
  },
  required: ['detectedSummary', 'items'],
};

function sanitizeString(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function normalizeDate(value) {
  const s = sanitizeString(value, 10);
  return /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s) ? s : '';
}

function normalizeTime(value) {
  const s = sanitizeString(value, 5);
  return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(s) ? s : '';
}

function normalizeKind(value) {
  return ['event', 'task', 'bill', 'reminder'].includes(value) ? value : 'task';
}

function normalizeUrgency(value) {
  return ['urgent', 'soon', 'relaxed'].includes(value) ? value : 'soon';
}

function normalizeReminderOffsets(list) {
  if (!Array.isArray(list) || list.length === 0) return ['H-1', 'Pagi H'];
  return list
    .map((v) => sanitizeString(String(v), 32))
    .filter(Boolean)
    .slice(0, 5);
}

function normalizeSubtasks(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item, idx) => {
      const title =
        typeof item === 'string'
          ? sanitizeString(item, 200)
          : sanitizeString(item?.title, 200);
      if (!title) return null;
      return {
        id: `st_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        done: false,
      };
    })
    .filter(Boolean)
    .slice(0, 30);
}

function formatYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(baseDate, days) {
  const copy = new Date(baseDate.getTime());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function nextWeekday(baseDate, targetDow, forceNextWeek = false) {
  const current = baseDate.getDay();
  let diff = (targetDow - current + 7) % 7;
  if (diff === 0) diff = 7;
  if (forceNextWeek && diff < 7) diff += 7;
  return addDays(baseDate, diff);
}

/**
 * Smart local Indonesian/English NLP parser fallback when GEMINI_API_KEY is not configured.
 * Handles relative Indonesian dates, times, URLs, urgency keywords, and multi-item brain-dumps.
 */
function fallbackExtractFromText(rawText, referenceIsoDate) {
  const baseDate = referenceIsoDate && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(referenceIsoDate)
    ? new Date(`${referenceIsoDate}T12:00:00`)
    : new Date();

  const cleaned = rawText.replace(/\r/g, '').trim();
  if (!cleaned) {
    return {
      detectedSummary: 'Tidak ada teks yang terdeteksi.',
      items: [],
    };
  }

  // Split messy brain-dumps on newlines, bullets, or Indonesian connectors like "terus", "sama", "juga"
  const rawChunks = cleaned
    .split(/\n+|(?:\s*;\s*)|(?:\b(?:terus|trus|lalu|dan juga)\b)/i)
    .map((c) => c.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter((c) => c.length >= 3);

  const chunks = rawChunks.length > 0 ? rawChunks.slice(0, 8) : [cleaned];

  const dayMap = {
    minggu: 0, ahad: 0, sunday: 0,
    senin: 1, monday: 1,
    selasa: 2, tuesday: 2,
    rabu: 3, wednesday: 3,
    kamis: 4, thursday: 4,
    jumat: 5, "jum'at": 5, friday: 5,
    sabtu: 6, saturday: 6,
  };

  const monthMap = {
    januari: 0, jan: 0, january: 0,
    februari: 1, feb: 1, february: 1,
    maret: 2, mar: 2, march: 2,
    april: 3, apr: 3,
    mei: 4, may: 4,
    juni: 5, jun: 5, june: 5,
    juli: 6, jul: 6, july: 6,
    agustus: 7, agu: 7, agt: 7, aug: 7, august: 7,
    september: 8, sep: 8, sept: 8,
    oktober: 9, okt: 9, oct: 9, october: 9,
    november: 10, nov: 10,
    desember: 11, des: 11, dec: 11, december: 11,
  };

  const items = chunks.map((chunk) => {
    const lower = chunk.toLowerCase();

    // 1. Extract URL or location
    const urlMatch = chunk.match(/https?:\/\/[^\s<>")]+/i);
    let locationOrLink = urlMatch ? urlMatch[0] : '';
    if (!locationOrLink) {
      const locMatch = chunk.match(/\b(?:di|at|via|ruang|gedung|lokasi:?)\s+([A-Za-z0-9\s.,/-]{3,45}?)(?=\s+(?:jam|pukul|besok|lusa|hari|tanggal|tgl|minggu|senin|selasa|rabu|kamis|jumat|sabtu)\b|[,.!?]|$)/i);
      if (locMatch) locationOrLink = locMatch[1].trim();
    }

    // 2. Resolve date
    let resolvedDate = '';
    const explicitDate = lower.match(/\b(\d{1,2})\s+(januari|jan|january|februari|feb|february|maret|mar|march|april|apr|mei|may|juni|jun|june|juli|jul|july|agustus|agu|agt|aug|august|september|sep|sept|oktober|okt|oct|october|november|nov|desember|des|dec|december)(?:\s+(\d{4}))?\b/i);
    const slashDate = lower.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/);

    if (/\bhari ini\b|\btoday\b|\bnanti\b|\bsekarang\b/.test(lower)) {
      resolvedDate = formatYmd(baseDate);
    } else if (/\bbesok\b|\btomorrow\b|\bbsk\b/.test(lower)) {
      resolvedDate = formatYmd(addDays(baseDate, 1));
    } else if (/\blusa\b/.test(lower)) {
      resolvedDate = formatYmd(addDays(baseDate, 2));
    } else if (explicitDate) {
      const day = Number(explicitDate[1]);
      const month = monthMap[explicitDate[2].toLowerCase()];
      const year = explicitDate[3] ? Number(explicitDate[3]) : baseDate.getFullYear();
      const dt = new Date(year, month, day, 12, 0, 0);
      if (!explicitDate[3] && dt < addDays(baseDate, -1)) {
        dt.setFullYear(year + 1);
      }
      resolvedDate = formatYmd(dt);
    } else if (slashDate) {
      const day = Number(slashDate[1]);
      const month = Number(slashDate[2]) - 1;
      let year = slashDate[3] ? Number(slashDate[3]) : baseDate.getFullYear();
      if (year < 100) year += 2000;
      if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        resolvedDate = formatYmd(new Date(year, month, day, 12, 0, 0));
      }
    } else {
      for (const [name, dow] of Object.entries(dayMap)) {
        const re = new RegExp(`\\b${name}(?:\\s+depan)?\\b`, 'i');
        const m = lower.match(re);
        if (m) {
          const isNextWeek = /depan/i.test(m[0]);
          resolvedDate = formatYmd(nextWeekday(baseDate, dow, isNextWeek));
          break;
        }
      }
    }

    // 3. Resolve time
    let resolvedTime = '';
    const timeMatch = lower.match(/(?:\b(?:jam|pukul|pkl|at)\s*)(\d{1,2})(?:[:.](\d{2}))?\s*(pagi|siang|sore|malam|mlm|am|pm)?\b/i)
      || lower.match(/\b(\d{1,2})[:.](\d{2})\s*(wib|wita|wit|am|pm)?\b/i);
    if (timeMatch) {
      let hh = Number(timeMatch[1]);
      const mm = timeMatch[2] ? Number(timeMatch[2]) : 0;
      const period = (timeMatch[3] || '').toLowerCase();
      if ((period === 'sore' || period === 'malam' || period === 'mlm' || period === 'pm') && hh < 12) {
        hh += 12;
      } else if (period === 'siang' && hh >= 1 && hh <= 5) {
        hh += 12;
      } else if (period === 'am' && hh === 12) {
        hh = 0;
      } else if (!period && hh >= 1 && hh <= 6 && /malam|sore|deadline|kumpul/i.test(lower)) {
        hh += 12;
      }
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        resolvedTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
      }
    } else if (/\bpagi\b/.test(lower)) {
      resolvedTime = '08:00';
    } else if (/\bsiang\b/.test(lower)) {
      resolvedTime = '13:00';
    } else if (/\bsore\b/.test(lower)) {
      resolvedTime = '16:00';
    } else if (/\bmalam\b|\bmlm\b/.test(lower)) {
      resolvedTime = '20:00';
    }

    // 4. Kind & urgency
    let kind = 'task';
    if (/\b(tagihan|bayar|cicilan|listrik|wifi|kost|kos|bpjs|invoice|transfer|utang)\b/i.test(lower)) {
      kind = 'bill';
    } else if (/\b(rapat|meeting|meet|zoom|seminar|webinar|acara|kelas|kuliah|presentasi|interview|wawancara|kondangan|hangout|dokter|janji)\b/i.test(lower)) {
      kind = 'event';
    } else if (/\b(ingatkan|jangan lupa|beli|bawa|cek|hubungi|chat|telepon)\b/i.test(lower)) {
      kind = 'reminder';
    }

    let urgency = 'soon';
    if (/\b(urgent|penting|segera|darurat|deadline|wajib|hari ini|besok|jangan sampai lupa)\b/i.test(lower)) {
      urgency = 'urgent';
    } else if (/\b(santai|kapan-kapan|opsional|nanti aja|bulan depan)\b/i.test(lower)) {
      urgency = 'relaxed';
    }

    // 5. Clean title
    let title = chunk
      .replace(/https?:\/\/[^\s<>")]+/gi, '')
      .replace(/^(?:eh|tolong|ingatkan(?:\s+aku)?|jangan lupa|btw|fyi|info)\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (title.length > 90) {
      title = `${title.slice(0, 87).trim()}...`;
    }
    if (title.length > 0) {
      title = title.charAt(0).toUpperCase() + title.slice(1);
    } else {
      title = 'Catatan Cepat';
    }

    return {
      title,
      kind,
      urgency,
      date: resolvedDate,
      time: resolvedTime,
      endTime: '',
      locationOrLink: sanitizeString(locationOrLink, 500),
      summary: sanitizeString(chunk, 300),
      subtasks: [],
      reminderOffsets: urgency === 'urgent' ? ['H-1', 'Pagi H', '1 jam sebelum'] : ['H-1', 'Pagi H'],
    };
  });

  return {
    detectedSummary: `Berhasil merapikan ${items.length} item dari catatan mentahmu.`,
    items,
  };
}

function detectDuplicatesAndConflicts(extractedItems, existingItems) {
  const safeExisting = Array.isArray(existingItems) ? existingItems : [];

  const tokenize = (str) =>
    String(str || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3);

  return extractedItems.map((item) => {
    const warnings = [];
    const tokens = new Set(tokenize(item.title));

    for (const ex of safeExisting) {
      if (ex.status === 'done' || ex.status === 'archived') continue;
      const exTokens = tokenize(ex.title);
      const overlap = exTokens.filter((w) => tokens.has(w)).length;
      const similarity =
        tokens.size > 0 && exTokens.length > 0
          ? overlap / Math.max(tokens.size, exTokens.length)
          : 0;

      if (similarity >= 0.55 || (item.title.toLowerCase() === String(ex.title || '').toLowerCase())) {
        warnings.push({
          type: 'duplicate',
          message: `Mirip dengan jadwal tersimpan: "${ex.title}"${ex.date ? ` (${ex.date})` : ''}`,
        });
        break;
      }

      if (item.date && ex.date && item.date === ex.date && item.time && ex.time) {
        const [h1, m1] = item.time.split(':').map(Number);
        const [h2, m2] = ex.time.split(':').map(Number);
        const diffMin = Math.abs(h1 * 60 + m1 - (h2 * 60 + m2));
        if (diffMin <= 60) {
          warnings.push({
            type: 'conflict',
            message: `Berdekatan/bentrok jam (${ex.time}) dengan "${ex.title}"`,
          });
          break;
        }
      }
    }

    return {
      ...item,
      warnings,
    };
  });
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
  });
});

app.post('/api/extract', upload.single('file'), async (req, res) => {
  try {
    const rawText = sanitizeString(req.body?.text || '', 8000);
    const referenceDate = sanitizeString(req.body?.referenceDate || '', 20);
    const timezone = sanitizeString(req.body?.timezone || 'Asia/Jakarta', 64);
    const sourceType = sanitizeString(req.body?.sourceType || 'text', 20);
    const file = req.file;

    let existingItems = [];
    if (req.body?.existingItems) {
      try {
        existingItems = JSON.parse(req.body.existingItems);
      } catch {
        existingItems = [];
      }
    }

    if (!rawText && !file) {
      return res.status(400).json({
        error: 'Masukkan teks, tempel screenshot, unggah PDF, atau rekam suara terlebih dahulu.',
      });
    }

    // Allow server env GEMINI_API_KEY, or optional session-only key passed via header
    const headerKey = sanitizeString(req.get('x-gemini-api-key') || '', 256);
    const apiKey = process.env.GEMINI_API_KEY || headerKey;

    if (!apiKey) {
      if (file && !rawText) {
        return res.status(200).json({
          engine: 'fallback',
          needsApiKeyForMedia: true,
          detectedSummary:
            'File diterima, namun kunci Gemini AI belum aktif untuk membaca gambar/PDF/audio secara langsung. Tambahkan catatan singkat atau aktifkan Gemini API Key di Pengaturan.',
          items: [
            {
              title: file.originalname
                ? `Tinjau: ${file.originalname.replace(/\.[^.]+$/, '').slice(0, 80)}`
                : 'Tinjau Lampiran',
              kind: 'reminder',
              urgency: 'soon',
              date: normalizeDate(referenceDate),
              time: '',
              endTime: '',
              locationOrLink: '',
              summary: `Lampiran ${file.mimetype || 'berkas'} (${Math.round(file.size / 1024)} KB) — aktifkan Gemini API Key agar isi gambar/PDF/suara terbaca otomatis.`,
              rawInput: `[Lampiran: ${file.originalname || file.mimetype}]`,
              sourceType: sourceType || 'image',
              subtasks: [],
              reminderOffsets: ['H-1', 'Pagi H'],
              warnings: [],
            },
          ],
        });
      }

      const fallback = fallbackExtractFromText(rawText, referenceDate);
      const enriched = detectDuplicatesAndConflicts(
        fallback.items.map((item) => ({
          ...item,
          rawInput: sanitizeString(rawText, 4000),
          sourceType: ['text', 'image', 'pdf', 'voice', 'share'].includes(sourceType)
            ? sourceType
            : 'text',
        })),
        existingItems
      );

      return res.json({
        engine: 'fallback',
        needsApiKeyForMedia: Boolean(file),
        detectedSummary: fallback.detectedSummary,
        items: enriched,
      });
    }

    // Use official @google/genai Interactions API with gemini-4-hydrogen
    const ai = new GoogleGenAI({ apiKey });

    const inputParts = [
      {
        type: 'text',
        text: [
          `Hari ini adalah ${referenceDate || new Date().toISOString().slice(0, 10)} (zona waktu pengguna: ${timezone}).`,
          rawText
            ? `Informasi mentah dari pengguna:\n"""\n${rawText}\n"""`
            : 'Analisis lampiran media (gambar/poster/screenshot, dokumen PDF, atau rekaman suara) berikut dan ekstrak semua tugas, acara, tagihan, atau pengingat penting.',
        ].join('\n\n'),
      },
    ];

    if (file) {
      const base64Data = file.buffer.toString('base64');
      const mime = file.mimetype || 'application/octet-stream';
      if (mime.startsWith('image/')) {
        inputParts.push({
          type: 'image',
          data: base64Data,
          mime_type: mime,
        });
      } else if (mime === 'application/pdf') {
        inputParts.push({
          type: 'document',
          data: base64Data,
          mime_type: 'application/pdf',
        });
      } else if (mime.startsWith('audio/')) {
        inputParts.push({
          type: 'audio',
          data: base64Data,
          mime_type: mime,
        });
      }
    }

    const systemInstruction = [
      'Kamu adalah asisten AI ekstraksi jadwal & tugas "LemparAja" berbahasa Indonesia untuk orang yang pelupa dan malas mencatat manual.',
      'Tugasmu:',
      '1. Pisahkan info penting dari basa-basi (chat grup, poster, email, atau curhatan suara acak).',
      '2. Jika satu input memuat beberapa tugas/acara berbeda, pecah menjadi beberapa item di array "items".',
      '3. Terjemahkan semua waktu relatif ("besok", "lusa", "Jumat depan", "minggu ini", "sore", "malam") menjadi tanggal pasti YYYY-MM-DD dan jam 24-jam HH:MM berdasarkan tanggal hari ini yang diberikan.',
      '4. Jika ada tugas besar / pengumuman multi-tahap (misal pengumpulan berkas, persiapan seminar, beberapa syarat), pecah ke dalam array "subtasks" (2-5 langkah konkret).',
      '5. Ekstrak lokasi, ruang, atau tautan (Zoom/Meet/Drive/form) ke "locationOrLink".',
      '6. Tentukan "kind" (event/task/bill/reminder) dan "urgency" (urgent jika H-0/H-1/deadline ketat/penting, soon jika beberapa hari lagi, relaxed jika santai/tanpa tenggat ketat).',
      '7. Kembalikan HANYA JSON yang valid sesuai skema.',
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      system_instruction: systemInstruction,
      input: inputParts,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: EXTRACTION_SCHEMA,
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text || '{}');
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];

    const normalizedItems = rawItems.slice(0, 12).map((item) => ({
      title: sanitizeString(item.title, 200) || 'Jadwal Baru',
      kind: normalizeKind(item.kind),
      urgency: normalizeUrgency(item.urgency),
      date: normalizeDate(item.date),
      time: normalizeTime(item.time),
      endTime: normalizeTime(item.endTime),
      locationOrLink: sanitizeString(item.locationOrLink, 500),
      summary: sanitizeString(item.summary, 1000),
      rawInput: sanitizeString(
        rawText || (file ? `[Lampiran: ${file.originalname || file.mimetype}]` : ''),
        4000
      ),
      sourceType: ['text', 'image', 'pdf', 'voice', 'share'].includes(sourceType)
        ? sourceType
        : file?.mimetype?.startsWith('image/')
          ? 'image'
          : file?.mimetype === 'application/pdf'
            ? 'pdf'
            : file?.mimetype?.startsWith('audio/')
              ? 'voice'
              : 'text',
      subtasks: normalizeSubtasks(item.subtasks),
      reminderOffsets: normalizeReminderOffsets(item.reminderOffsets),
    }));

    const enriched = detectDuplicatesAndConflicts(normalizedItems, existingItems);

    return res.json({
      engine: 'gemini',
      detectedSummary:
        sanitizeString(parsed.detectedSummary, 300) ||
        `AI mengekstrak ${enriched.length} item siap simpan.`,
      items: enriched,
    });
  } catch (err) {
    console.error('Extract error:', err?.message || err);
    return res.status(500).json({
      error: 'Gagal memproses input saat ini. Periksa koneksi atau coba lagi.',
    });
  }
});

// Server fallback for Web Share Target POST if SW is not active yet
app.post('/share-target', upload.single('media'), (req, res) => {
  const parts = [req.body?.title, req.body?.text, req.body?.url]
    .map((v) => sanitizeString(v, 1000))
    .filter(Boolean);
  const query = new URLSearchParams();
  if (parts.length > 0) {
    query.set('sharedText', parts.join('\n').slice(0, 1500));
  }
  res.redirect(303, `/?${query.toString()}`);
});

// Serve built Vite frontend
const distDir = path.join(__dirname, 'dist');
app.use(express.static(distDir));
app.get('/{*splat}', (_req, res) => {
  res.sendFile(path.join(distDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`LemparAja server ready at http://localhost:${PORT}`);
});
