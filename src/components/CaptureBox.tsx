import { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Paperclip,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { SourceType } from '../types';

interface CaptureBoxProps {
  onExtract: (payload: {
    text: string;
    file: File | null;
    sourceType: SourceType;
  }) => Promise<void>;
  isExtracting: boolean;
  initialVoiceMode?: boolean;
  externalText?: string;
  onExternalTextConsumed?: () => void;
}

const DEMO_SAMPLES = [
  {
    label: 'Chat grup WA berantakan',
    text: 'Eh guys fyi besok jam 14.30 ada rapat panitia di Zoom https://zoom.us/j/987654 terus jangan lupa hari Jumat malam jam 21.00 deadline kumpul revisi laporan ke Drive',
  },
  {
    label: 'Tagihan & urusan pribadi',
    text: 'Lusa bayar tagihan listrik dan wifi kosan jangan sampai telat, sama Minggu sore janjian ke dokter gigi di Klinik Sehat',
  },
  {
    label: 'Tugas besar multi-tahap',
    text: 'Deadline presentasi proyek akhir hari Kamis depan jam 10 pagi: harus beresin slide, rekam demo video 3 menit, terus upload PDF ke portal kampus',
  },
];

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function CaptureBox({
  onExtract,
  isExtracting,
  initialVoiceMode,
  externalText,
  onExternalTextConsumed,
}: CaptureBoxProps) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRef = useRef<SpeechRecognitionLike | null>(null);
  const liveTranscriptRef = useRef<string>('');
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (externalText) {
      setText(externalText);
      onExternalTextConsumed?.();
    }
  }, [externalText, onExternalTextConsumed]);

  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (initialVoiceMode) {
      // Focus attention cleanly without forcing mic permission unexpectedly before user click
      setVoiceError('Tekan tombol "Rekam Suara" di bawah untuk mulai bicara.');
    }
  }, [initialVoiceMode]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      speechRef.current?.stop();
    };
  }, []);

  function attachFile(incoming: File | null) {
    if (!incoming) return;
    if (incoming.size > 15 * 1024 * 1024) {
      setVoiceError('Ukuran file maksimal 15 MB.');
      return;
    }
    setVoiceError('');
    setFile(incoming);
  }

  function handlePaste(e: React.ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === 'file') {
        const pastedFile = item.getAsFile();
        if (pastedFile) {
          e.preventDefault();
          attachFile(pastedFile);
          return;
        }
      }
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile) {
      attachFile(droppedFile);
    }
  }

  // IME-safe Enter-to-submit (per Modern Web Guidance)
  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      if ((text.trim() || file) && !isExtracting) {
        formRef.current?.requestSubmit();
      }
    }
  }

  async function startRecording() {
    setVoiceError('');
    liveTranscriptRef.current = '';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        try {
          speechRef.current?.stop();
        } catch {
          // Ignore already stopped speech recognition
        }

        const blobType = recorder.mimeType || 'audio/webm';
        const audioBlob = new Blob(chunksRef.current, { type: blobType });
        const audioFile = new File([audioBlob], `rekaman-${Date.now()}.webm`, {
          type: blobType.split(';')[0],
        });

        const transcript = liveTranscriptRef.current.trim();
        const combinedText = [text.trim(), transcript].filter(Boolean).join('\n');
        setText(combinedText);
        setFile(audioFile);
        setIsRecording(false);
        setRecordSeconds(0);

        await onExtract({
          text: combinedText,
          file: audioFile,
          sourceType: 'voice',
        });
        setText('');
        setFile(null);
      };

      // Optional live Indonesian speech-to-text preview & fallback
      const w = window as unknown as {
        SpeechRecognition?: new () => SpeechRecognitionLike;
        webkitSpeechRecognition?: new () => SpeechRecognitionLike;
      };
      const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
      if (SpeechCtor) {
        try {
          const rec = new SpeechCtor();
          rec.lang = 'id-ID';
          rec.continuous = true;
          rec.interimResults = true;
          rec.onresult = (ev) => {
            let full = '';
            for (let i = 0; i < ev.results.length; i++) {
              full += `${ev.results[i][0].transcript} `;
            }
            liveTranscriptRef.current = full.trim();
            setText(liveTranscriptRef.current);
          };
          rec.onerror = () => {};
          rec.start();
          speechRef.current = rec;
        } catch {
          // Audio blob still uploads to multimodal AI
        }
      }

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setVoiceError('Akses mikrofon ditolak atau tidak tersedia di perangkat ini.');
    }
  }

  function stopRecording() {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if ((!text.trim() && !file) || isExtracting) return;

    const sourceType: SourceType = file
      ? file.type.startsWith('image/')
        ? 'image'
        : file.type === 'application/pdf'
          ? 'pdf'
          : file.type.startsWith('audio/')
            ? 'voice'
            : 'text'
      : 'text';

    await onExtract({
      text: text.trim(),
      file,
      sourceType,
    });
    setText('');
    setFile(null);
  }

  const formatTimer = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <section
      className={`card capture-card ${isDragging ? 'dragging' : ''}`}
      aria-labelledby="capture-heading"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      <div className="capture-header">
        <div>
          <h2 id="capture-heading" className="capture-heading">
            Lempar Info Apa Aja
          </h2>
          <p className="capture-subtitle">
            Tempel chat WA, screenshot poster, PDF, atau rekam curhatan suara — biar AI yang rapikan.
          </p>
        </div>
      </div>

      <form ref={formRef} onSubmit={handleSubmit}>
        <label htmlFor="capture-input" className="visually-hidden">
          Masukkan teks, tempel gambar, atau rekam suara
        </label>
        <textarea
          id="capture-input"
          className="capture-textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          placeholder={
            isRecording
              ? 'Sedang mendengarkan... bicara santai saja, lalu tekan Berhenti.'
              : 'Contoh: "Eh besok jam 2 siang rapat panitia di Zoom, terus Minggu malam deadline tugas..." atau tekan Ctrl+V untuk tempel screenshot!'
          }
          disabled={isExtracting}
        />

        {file && (
          <div className="attachment-chip">
            <div className="attachment-meta">
              {previewUrl ? (
                <img src={previewUrl} alt="Pratinjau lampiran" className="attachment-preview-img" />
              ) : file.type === 'application/pdf' ? (
                <FileText size={20} />
              ) : (
                <ImageIcon size={20} />
              )}
              <div style={{ minWidth: 0 }}>
                <div className="attachment-name">{file.name}</div>
                <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                  {(file.size / 1024).toFixed(0)} KB · Siap diekstrak
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              aria-label="Hapus lampiran"
              onClick={() => setFile(null)}
            >
              <X size={16} />
            </button>
          </div>
        )}

        {voiceError && (
          <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: 'var(--urgent)' }}>
            {voiceError}
          </p>
        )}

        <div className="capture-toolbar">
          <div className="capture-inputs">
            <button
              type="button"
              className={`voice-btn ${isRecording ? 'recording' : ''}`}
              onClick={isRecording ? stopRecording : startRecording}
              disabled={isExtracting}
              aria-pressed={isRecording}
            >
              {isRecording ? (
                <>
                  <Square size={15} fill="currentColor" />
                  <span>Berhenti ({formatTimer(recordSeconds)})</span>
                </>
              ) : (
                <>
                  <Mic size={16} />
                  <span>Rekam Suara</span>
                </>
              )}
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf,audio/*"
              className="visually-hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0] || null;
                attachFile(picked);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              className="btn btn-icon"
              title="Unggah screenshot, foto poster, PDF, atau audio"
              aria-label="Unggah screenshot, PDF, atau audio"
              onClick={() => fileInputRef.current?.click()}
              disabled={isExtracting || isRecording}
            >
              <Paperclip size={17} />
            </button>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={isExtracting || isRecording || (!text.trim() && !file)}
          >
            {isExtracting ? (
              <>
                <Loader2 size={16} className="spin" />
                <span>Merapikan...</span>
              </>
            ) : (
              <>
                <Sparkles size={16} />
                <span>Rapikan Sekarang</span>
                <Send size={14} />
              </>
            )}
          </button>
        </div>
      </form>

      <div className="demo-chips" aria-label="Contoh cepat">
        <span style={{ fontSize: '0.75rem', color: 'var(--muted)', alignSelf: 'center' }}>
          Coba cepat:
        </span>
        {DEMO_SAMPLES.map((sample) => (
          <button
            key={sample.label}
            type="button"
            className="demo-chip"
            disabled={isExtracting}
            onClick={() => setText(sample.text)}
          >
            {sample.label}
          </button>
        ))}
      </div>
    </section>
  );
}
