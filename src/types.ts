import type { Timestamp } from 'firebase/firestore';

export type CaptureKind = 'event' | 'task' | 'bill' | 'reminder';
export type CaptureStatus = 'active' | 'done' | 'archived';
export type CaptureUrgency = 'urgent' | 'soon' | 'relaxed';
export type SourceType = 'text' | 'image' | 'pdf' | 'voice' | 'share';

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
}

export interface CaptureWarning {
  type: 'duplicate' | 'conflict';
  message: string;
}

export interface CaptureItem {
  id: string;
  ownerId: string;
  title: string;
  kind: CaptureKind;
  status: CaptureStatus;
  urgency: CaptureUrgency;
  date: string; // YYYY-MM-DD or ''
  time: string; // HH:MM or ''
  endTime: string; // HH:MM or ''
  locationOrLink: string;
  summary: string;
  rawInput: string;
  sourceType: SourceType;
  subtasks: Subtask[];
  reminderOffsets: string[];
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface DraftCapture {
  tempId: string;
  title: string;
  kind: CaptureKind;
  urgency: CaptureUrgency;
  date: string;
  time: string;
  endTime: string;
  locationOrLink: string;
  summary: string;
  rawInput: string;
  sourceType: SourceType;
  subtasks: Subtask[];
  reminderOffsets: string[];
  warnings: CaptureWarning[];
}

export interface UserPreference {
  morningBriefingTime: string; // HH:MM
  notificationsEnabled: boolean;
  defaultReminders: string[];
  updatedAt?: Timestamp | null;
}

export interface ExtractResponse {
  engine: 'gemini' | 'fallback';
  needsApiKeyForMedia?: boolean;
  detectedSummary: string;
  items: Omit<DraftCapture, 'tempId'>[];
}
