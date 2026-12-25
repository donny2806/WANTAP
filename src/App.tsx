import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  HardDrive,
  Image as ImageIcon,
  Info,
  Layers,
  Link2,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  Monitor,
  MonitorDown,
  Moon,
  Network,
  PackageCheck,
  Palette,
  Paperclip,
  Pause,
  Pencil,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  Power,
  QrCode,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Server,
  Shield,
  Smartphone,
  Smile,
  Square,
  Sticker,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Video,
  Wifi,
  Briefcase,
  Globe,
  Mail,
  MapPin,
  Tag,
  X,
} from 'lucide-react';
import { WhatsAppAudiogramPlayer } from './components/WhatsAppAudiogramPlayer';
import { EMOJI_CATEGORIES } from './emojiData';
import {
  BUG_FIXES,
  COUNTRY_CODES,
  HLR_PROVINCE_MAP,
  PROVINCES,
  cleanAndFormatNumber,
  downloadTextFile,
  generateNumberRange,
  getSafeExternalUrl,
  getSafeQrSrc,
  sanitizePrefixInput,
  type BugFixItem,
} from './data/phoneData';
import {
  LANG_STORAGE_KEY,
  TRANSLATIONS,
  getInitialLang,
  translateServerStatus,
  type Lang,
} from './i18n';

type PageView = 'tools' | 'send' | 'inbox' | 'sessions' | 'fixes';
type ScanType = 'mass' | 'instant' | null;
type FileFilter = 'semua' | 'server.js' | 'index.html' | 'package.json';
type StandaloneName = 'server.js' | 'index.html' | 'package.json';
type SendStatus = 'pending' | 'waiting' | 'sending' | 'sent' | 'failed';
type SessionStatus = 'idle' | 'initializing' | 'qr' | 'ready' | 'disconnected' | 'auth_failure';
type SessionAuthStage =
  | 'idle'
  | 'starting'
  | 'loading_wa'
  | 'qr_ready'
  | 'pairing_requesting'
  | 'pairing_code_ready'
  | 'authenticated'
  | 'syncing'
  | 'reconnecting'
  | 'ready'
  | 'error';

type ProxyProtocol = 'direct' | 'http' | 'https' | 'socks4' | 'socks5';

interface SessionProxyConfigSnapshot {
  protocol: ProxyProtocol;
  host: string;
  port: number | null;
  username: string;
  hasPassword: boolean;
  enabled: boolean;
}

interface SessionGeoInfo {
  publicIp: string | null;
  countryCode: string | null;
  countryName: string | null;
  city: string | null;
  region: string | null;
  isp: string | null;
  checkedAt: number | null;
  viaProxy: boolean;
  proxyProtocol: ProxyProtocol;
  error: string | null;
}

interface SessionBandwidthSnapshot {
  rxBytes: number;
  txBytes: number;
  rxBps: number;
  txBps: number;
}

interface SessionSnapshot {
  id: string;
  slot: number;
  label: string;
  phoneDigits: string | null;
  pushname: string | null;
  everConnected: boolean;
  lastConnectedAt: number | null;
  lastDisconnectedAt: number | null;
  lastDisconnectReason: string | null;
  status: SessionStatus;
  isReady: boolean;
  isInitializing: boolean;
  isActive: boolean;
  hasSavedAuth: boolean;
  hasAuthenticated?: boolean;
  authStage?: SessionAuthStage;
  authMessage?: string | null;
  authProgress?: number | null;
  qrCodeUrl: string | null;
  pairingCode: string | null;
  pairingPhone: string | null;
  pairingRequestedAt?: number | null;
  pairingLoading?: boolean;
  latencyMs?: number | null;
  pingCheckedAt?: number | null;
  proxyConfig?: SessionProxyConfigSnapshot;
  ipInfo?: SessionGeoInfo | null;
  bandwidth?: SessionBandwidthSnapshot;
}

interface SystemMetricHistoryPoint {
  ts: number;
  cpuPct: number;
  ramPct: number;
  gpuPct: number | null;
  localRxBps: number;
  localTxBps: number;
  waRxBps: number;
  waTxBps: number;
}

interface SystemMetricsPayload {
  ts: number;
  platform: string;
  cpu: {
    usagePct: number;
    cores: number;
    model: string;
    loadAvg1m: number;
  };
  memory: {
    usedBytes: number;
    totalBytes: number;
    usagePct: number;
    processRssBytes: number;
  };
  gpu: {
    name: string;
    utilizationPct: number | null;
    vramUsedMb: number | null;
    vramTotalMb: number | null;
    supportedLiveUsage: boolean;
  };
  localNetwork: {
    rxBps: number;
    txBps: number;
    totalRxBytes: number;
    totalTxBytes: number;
    interfaces: Array<{ name: string; address: string }>;
  };
  bandwidth: {
    totalRxBytes: number;
    totalTxBytes: number;
    totalRxBps: number;
    totalTxBps: number;
    sessions: Array<{
      sessionId: string;
      label: string;
      status: string;
      viaProxy: boolean;
      proxyProtocol: ProxyProtocol;
      publicIp: string | null;
      countryCode: string | null;
      rxBytes: number;
      txBytes: number;
      rxBps: number;
      txBps: number;
    }>;
  };
  history: SystemMetricHistoryPoint[];
}

interface FailoverNotice {
  fromSessionId: string;
  fromLabel: string;
  toSessionId: string;
  toLabel: string;
  toPhone: string | null;
  reason: string;
  timestamp: number;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface BulkSendRow {
  index: number;
  originalNumber: string;
  formattedNumber: string;
  status: SendStatus;
  detail: string;
  delayRemainingSec?: number;
}

interface ScanRow {
  index: number;
  originalNumber: string;
  waLinkDigits: string;
  isRegistered: boolean;
  isError?: boolean;
  detail: string;
  profilePicUrl: string | null;
}

interface FormattedPreviewRow {
  original: string;
  formatted: string;
  waLink: string | null;
  valid: boolean;
}

interface FileMeta {
  name: StandaloneName;
  size: number;
  available: boolean;
}

interface Notice {
  type: 'info' | 'success' | 'error' | 'warning';
  text: string;
}

interface FloatingToast {
  id: number;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
}

interface NotifLogEntry {
  id: number;
  type: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  timestamp: number;
  read: boolean;
}

interface PhotoPreviewItem {
  url: string;
  label: string;
  subtitle?: string;
  waLinkDigits?: string;
  allowDataImage?: boolean;
}

interface PhotoPreviewState {
  items: PhotoPreviewItem[];
  index: number;
}

interface InboxCallInfo {
  isVideo: boolean;
  isMissed: boolean;
  isOutgoing: boolean;
  durationSec: number;
  subtype?: string;
}

interface InboxCallLogEntry {
  id: string;
  chatId: string;
  name: string;
  phoneDigits: string;
  profilePicUrl: string | null;
  timestamp: number;
  isVideo: boolean;
  isMissed: boolean;
  isOutgoing: boolean;
  durationSec: number;
}

interface InboxContact {
  id: string;
  jid: string;
  name: string;
  phoneDigits: string;
  profilePicUrl: string | null;
  isCustom?: boolean;
}

interface InboxStoryItem {
  id: string;
  type: string;
  body: string;
  caption: string;
  backgroundColor: string;
  timestamp: number;
  isFromMe: boolean;
  hasMedia: boolean;
  viewed: boolean;
  mimetype: string;
  thumbnail?: string | null;
}

interface InboxStoryGroup {
  authorId: string;
  name: string;
  phoneDigits: string;
  profilePicUrl: string | null;
  hasUnviewed: boolean;
  latestTimestamp: number;
  items: InboxStoryItem[];
}

type AttachmentKind = 'image' | 'video' | 'audio' | 'voice' | 'document';

interface MessageAckMeta {
  ack: number;
  sentAt: number | null;
  deliveredAt: number | null;
  readAt: number | null;
}

interface PresenceInfo {
  isOnline: boolean;
  state: 'available' | 'composing' | 'recording' | 'unavailable';
  lastSeen: number | null;
}

interface MessageReceiptEntry {
  id: string;
  t: number;
}

interface MessageInfoModalState {
  loading: boolean;
  message: InboxMessage;
  ackMeta: MessageAckMeta | null;
  delivery: MessageReceiptEntry[];
  read: MessageReceiptEntry[];
  played: MessageReceiptEntry[];
  deliveryRemaining: number;
  readRemaining: number;
  error?: string;
}

interface StagedAttachment {
  kind: AttachmentKind;
  originalKind: AttachmentKind;
  mimetype: string;
  base64Data: string;
  previewUrl: string | null;
  filename: string;
  sizeBytes: number;
}

interface InboxChat {
  id: string;
  name: string;
  phoneDigits: string;
  isGroup: boolean;
  participantCount?: number | null;
  profilePicUrl: string | null;
  unreadCount: number;
  timestamp: number;
  lastMessageId?: string | null;
  lastMessagePreview: string;
  lastMessageFromMe: boolean;
  lastMessageAck?: number | null;
}

interface BusinessHourSlot {
  open: string;
  close: string;
}

interface BusinessDaySchedule {
  day: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  mode: 'open_24h' | 'specific_hours' | 'appointment_only' | 'closed';
  slots: BusinessHourSlot[];
}

interface ParsedBusinessHours {
  timezone: string | null;
  days: BusinessDaySchedule[];
}

const BIZ_DAY_NAMES: Record<'id' | 'en', Record<BusinessDaySchedule['day'], string>> = {
  id: { mon: 'Senin', tue: 'Selasa', wed: 'Rabu', thu: 'Kamis', fri: 'Jumat', sat: 'Sabtu', sun: 'Minggu' },
  en: { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' },
};

const WA_GROUP_SENDER_COLORS = [
  'text-[#53bdeb]',
  'text-[#e542a3]',
  'text-[#ffa93b]',
  'text-[#35cd96]',
  'text-[#a477f5]',
  'text-[#ff8a65]',
  'text-[#4dd0e1]',
  'text-[#d4e157]',
];

function getWaSenderColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = ((h << 5) - h + seed.charCodeAt(i)) | 0;
  }
  return WA_GROUP_SENDER_COLORS[Math.abs(h) % WA_GROUP_SENDER_COLORS.length];
}

function getBusinessOpenState(hours: ParsedBusinessHours): {
  todayKey: BusinessDaySchedule['day'];
  isOpenNow: boolean;
  is24h: boolean;
  isAppointment: boolean;
  todaySummary: string | null;
} {
  const dayMap: BusinessDaySchedule['day'][] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  let nowDate = new Date();
  let currentMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  let weekdayIdx = nowDate.getDay();
  if (hours.timezone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: hours.timezone,
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).formatToParts(nowDate);
      const wd = parts.find((p) => p.type === 'weekday')?.value.toLowerCase().slice(0, 3);
      const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
      const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
      const idx = dayMap.indexOf(wd as BusinessDaySchedule['day']);
      if (idx >= 0) weekdayIdx = idx;
      if (Number.isFinite(hh) && Number.isFinite(mm)) currentMinutes = (hh % 24) * 60 + mm;
    } catch {
      // Gunakan waktu lokal browser jika timezone tidak dikenali
    }
  }
  const todayKey = dayMap[weekdayIdx];
  const todayEntry = hours.days.find((d) => d.day === todayKey);
  if (!todayEntry || todayEntry.mode === 'closed') {
    return { todayKey, isOpenNow: false, is24h: false, isAppointment: false, todaySummary: null };
  }
  if (todayEntry.mode === 'open_24h') {
    return { todayKey, isOpenNow: true, is24h: true, isAppointment: false, todaySummary: '00:00 - 24:00' };
  }
  if (todayEntry.mode === 'appointment_only') {
    return { todayKey, isOpenNow: false, is24h: false, isAppointment: true, todaySummary: null };
  }
  let openNow = false;
  for (const s of todayEntry.slots) {
    const [oh, om] = s.open.split(':').map(Number);
    const [ch, cm] = s.close.split(':').map(Number);
    const openM = oh * 60 + om;
    const closeM = ch * 60 + cm;
    if (closeM >= openM) {
      if (currentMinutes >= openM && currentMinutes < closeM) openNow = true;
    } else if (currentMinutes >= openM || currentMinutes < closeM) {
      openNow = true;
    }
  }
  const todaySummary = todayEntry.slots.map((s) => `${s.open}–${s.close}`).join(', ') || null;
  return { todayKey, isOpenNow: openNow, is24h: false, isAppointment: false, todaySummary };
}

interface MessageLinkPreview {
  url: string;
  domain: string;
  title: string | null;
  description: string | null;
  thumbnailUrl?: string | null;
  imageUrl?: string | null;
  siteName?: string | null;
  loading?: boolean;
}

interface InboxMessage {
  id: string;
  chatId: string;
  body: string;
  fromMe: boolean;
  timestamp: number;
  type: string;
  ack?: number;
  ackMeta?: MessageAckMeta | null;
  hasMedia: boolean;
  senderName: string;
  senderPhone: string;
  quotedBody: string | null;
  quotedId: string | null;
  filename: string | null;
  thumbnailUrl?: string | null;
  durationSec?: number | null;
  waveform?: number[] | null;
  callInfo?: InboxCallInfo | null;
  linkPreview?: MessageLinkPreview | null;
}

interface InboxMediaItem {
  loading: boolean;
  dataUrl?: string;
  mimetype?: string;
  filename?: string | null;
  error?: string;
}

function getSafeMediaDataUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  if (/^data:(image|video|audio|application|text)\/[a-zA-Z0-9.+-]+;base64,/i.test(url)) {
    if (/^data:(image\/svg\+xml|text\/html)/i.test(url)) return null;
    return url;
  }
  return null;
}

function getSafePreviewUrl(url: unknown, allowDataImage = false): string | null {
  if (allowDataImage) {
    const dataUrl = getSafeMediaDataUrl(url);
    if (dataUrl && dataUrl.toLowerCase().startsWith('data:image/')) {
      return dataUrl;
    }
  }
  return getSafeExternalUrl(url);
}

function countryCodeToFlag(code?: string | null): string {
  const cc = typeof code === 'string' ? code.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(cc)) return '🌐';
  const cp1 = 0x1f1e6 + (cc.charCodeAt(0) - 65);
  const cp2 = 0x1f1e6 + (cc.charCodeAt(1) - 65);
  return String.fromCodePoint(cp1, cp2);
}

function formatBytesShort(bytes: number): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatRateShort(bps: number): string {
  const n = Number(bps || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B/s';
  if (n < 1024) return `${Math.round(n)} B/s`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB/s`;
}

function extractFirstUrlFromText(text?: string | null): string | null {
  if (!text || typeof text !== 'string') return null;
  const m = text.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!m) return null;
  const cleaned = m[0].replace(/[),.!?;:'"\]]+$/, '');
  return getSafeExternalUrl(cleaned);
}

function renderTextWithClickableLinks(text: string) {
  const urlRegex = /(https?:\/\/[^\s<>"'`]+)/gi;
  const parts = text.split(urlRegex);
  return parts.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      const trailingMatch = part.match(/([),.!?;:'"\]]+)$/);
      const trailing = trailingMatch ? trailingMatch[1] : '';
      const rawUrl = trailing ? part.slice(0, -trailing.length) : part;
      const safeHref = getSafeExternalUrl(rawUrl);
      if (safeHref) {
        return (
          <span key={`lnk-${idx}`}>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#53bdeb] underline decoration-[#53bdeb]/50 underline-offset-2 hover:text-[#7cd3f7] hover:decoration-[#7cd3f7] break-all"
            >
              {rawUrl}
            </a>
            {trailing}
          </span>
        );
      }
    }
    return <span key={`txt-${idx}`}>{part}</span>;
  });
}

function MetricSparklineChart({
  primaryValues,
  primaryColor,
  secondaryValues,
  secondaryColor,
  maxFixed,
}: {
  primaryValues: number[];
  primaryColor: string;
  secondaryValues?: number[];
  secondaryColor?: string;
  maxFixed?: number;
}) {
  const w = 280;
  const h = 76;
  const padY = 6;
  const allVals = [...primaryValues, ...(secondaryValues || [])].filter((v) => Number.isFinite(v));
  const maxVal = maxFixed ?? Math.max(10, ...allVals);
  const buildPath = (vals: number[]) => {
    if (vals.length === 0) return '';
    if (vals.length === 1) {
      const y = h - padY - (Math.min(maxVal, Math.max(0, vals[0])) / maxVal) * (h - padY * 2);
      return `M 0 ${y.toFixed(1)} L ${w} ${y.toFixed(1)}`;
    }
    return vals
      .map((val, i) => {
        const x = (i / (vals.length - 1)) * w;
        const clamped = Math.min(maxVal, Math.max(0, val));
        const y = h - padY - (clamped / maxVal) * (h - padY * 2);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  };

  const pLine = buildPath(primaryValues);
  const pArea = pLine ? `${pLine} L ${w} ${h} L 0 ${h} Z` : '';
  const sLine = secondaryValues && secondaryValues.length > 0 ? buildPath(secondaryValues) : '';

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      className="h-[72px] w-full overflow-visible rounded-lg border border-[#143d20] bg-[#020804]"
    >
      <line x1="0" y1={h * 0.25} x2={w} y2={h * 0.25} stroke="#143d20" strokeDasharray="3 3" strokeWidth="1" />
      <line x1="0" y1={h * 0.5} x2={w} y2={h * 0.5} stroke="#143d20" strokeDasharray="3 3" strokeWidth="1" />
      <line x1="0" y1={h * 0.75} x2={w} y2={h * 0.75} stroke="#143d20" strokeDasharray="3 3" strokeWidth="1" />
      {pArea && <path d={pArea} fill={primaryColor} fillOpacity="0.16" />}
      {sLine && secondaryColor && (
        <path d={sLine} fill="none" stroke={secondaryColor} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {pLine && (
        <path d={pLine} fill="none" stroke={primaryColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

function formatChatTimestamp(unixSec: number): string {
  if (!unixSec || !Number.isFinite(unixSec)) return '';
  const date = new Date(unixSec * 1000);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit' });
}

function formatMessageTime(unixSec: number): string {
  if (!unixSec || !Number.isFinite(unixSec)) return '';
  const date = new Date(unixSec * 1000);
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatClockOnly(unixSec: number | null | undefined, lang: Lang): string {
  if (!unixSec || !Number.isFinite(unixSec)) return '';
  return new Date(unixSec * 1000).toLocaleTimeString(lang === 'en' ? 'en-US' : 'id-ID', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatReceiptDateTime(unixSec: number | null | undefined, lang: Lang): string {
  if (!unixSec || !Number.isFinite(unixSec)) return '';
  const date = new Date(unixSec * 1000);
  const now = new Date();
  const locale = lang === 'en' ? 'en-US' : 'id-ID';
  const timeStr = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((todayStart - dayStart) / 86400000);
  if (diffDays === 0) return timeStr;
  const dateStr = date.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
  return `${dateStr}, ${timeStr}`;
}

function getAvatarInitials(name: string): string {
  const cleaned = name.replace(/^\+/, '').trim();
  if (!cleaned) return 'WA';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
}

function getInitialBackendUrl(): string {
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem('wa_tool_backend_url');
    if (saved && /^https?:\/\//.test(saved)) {
      return saved.replace(/\/+$/, '');
    }
    return window.location.origin;
  }
  return 'http://localhost:3000';
}

function noticeClasses(type: Notice['type']): string {
  if (type === 'error') {
    return 'border-red-500/50 bg-red-950/60 text-red-200';
  }
  if (type === 'success') {
    return 'border-[#00ff66]/50 bg-[#052611]/80 text-[#86efac]';
  }
  return 'border-emerald-500/40 bg-[#061c0f]/80 text-emerald-200';
}

export default function App() {
  const [lang, setLang] = useState<Lang>(getInitialLang);
  const t = TRANSLATIONS[lang];
  const switchLang = (next: Lang) => {
    setLang(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
      document.documentElement.lang = next;
    }
  };
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window === 'undefined') return 'dark';
    return window.localStorage.getItem('wantap_theme') === 'light' ? 'light' : 'dark';
  });
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('theme-light', theme === 'light');
    document.documentElement.classList.toggle('dark', theme === 'dark');
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('wantap_theme', theme);
    }
  }, [theme]);

  // Custom UI Color Spectrum (Warna Kotak, Button, Background)
  const UI_CUSTOM_STORAGE_KEY = 'wantap_ui_custom_v1';
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const UI_SPECTRUM_PRESETS = [
    '#00ff66', '#10b981', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1',
    '#8b5cf6', '#a855f7', '#ec4899', '#f43f5e', '#ef4444', '#f97316',
    '#f59e0b', '#eab308', '#84cc16', '#ffffff', '#e2e8f0', '#64748b',
    '#334155', '#18181b', '#0f172a', '#071209', '#1f1024', '#000000',
  ];
  const sanitizeHexColor = (val: unknown): string => {
    return typeof val === 'string' && HEX_COLOR_RE.test(val.trim()) ? val.trim().toLowerCase() : '';
  };
  const hexToRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace('#', '');
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  };
  const getContrastText = (hex: string): string => {
    const [r, g, b] = hexToRgb(hex);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return lum > 155 ? '#0a0f0c' : '#ffffff';
  };
  const adjustHexLightness = (hex: string, delta: number): string => {
    const [r, g, b] = hexToRgb(hex);
    const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
    const nr = clamp(r + delta);
    const ng = clamp(g + delta);
    const nb = clamp(b + delta);
    return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
  };
  const [uiCustomColors, setUiCustomColors] = useState<{
    boxColor: string;
    buttonColor: string;
    bgColor: string;
    textColor: string;
  }>(() => {
    if (typeof window === 'undefined') return { boxColor: '', buttonColor: '', bgColor: '', textColor: '' };
    try {
      const raw = window.localStorage.getItem(UI_CUSTOM_STORAGE_KEY);
      if (!raw) return { boxColor: '', buttonColor: '', bgColor: '', textColor: '' };
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        boxColor: sanitizeHexColor(parsed?.boxColor),
        buttonColor: sanitizeHexColor(parsed?.buttonColor),
        bgColor: sanitizeHexColor(parsed?.bgColor),
        textColor: sanitizeHexColor(parsed?.textColor),
      };
    } catch {
      return { boxColor: '', buttonColor: '', bgColor: '', textColor: '' };
    }
  });
  const [uiPanelOpen, setUiPanelOpen] = useState(false);
  const [uiHexDrafts, setUiHexDrafts] = useState<Partial<Record<'boxColor' | 'buttonColor' | 'bgColor' | 'textColor', string>>>({});
  const [showInboxFabPopover, setShowInboxFabPopover] = useState(false);
  const [inboxFabPhone, setInboxFabPhone] = useState('');
  const [npmUpdateState, setNpmUpdateState] = useState<{
    running: boolean;
    task: 'update' | 'setup' | 'install_legacy' | 'build' | 'git_update' | null;
    status: 'idle' | 'running' | 'done' | 'error';
    message: string;
    output: string;
    missingPackages: string[];
  }>({
    running: false,
    task: null,
    status: 'idle',
    message: '',
    output: '',
    missingPackages: [],
  });
  const npmUpdatePrevRunningRef = useRef(false);

  const hasCustomUiColors = Boolean(
    uiCustomColors.boxColor ||
      uiCustomColors.buttonColor ||
      uiCustomColors.bgColor ||
      uiCustomColors.textColor,
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const bg = sanitizeHexColor(uiCustomColors.bgColor);
    const box = sanitizeHexColor(uiCustomColors.boxColor);
    const btn = sanitizeHexColor(uiCustomColors.buttonColor);
    const txt = sanitizeHexColor(uiCustomColors.textColor);

    if (bg) {
      root.classList.add('ui-custom-bg');
      root.style.setProperty('--ui-bg', bg);
    } else {
      root.classList.remove('ui-custom-bg');
      root.style.removeProperty('--ui-bg');
    }

    if (box) {
      const [r, g, b] = hexToRgb(box);
      const isLightBox = 0.299 * r + 0.587 * g + 0.114 * b > 155;
      root.classList.add('ui-custom-panel');
      root.style.setProperty('--ui-panel', box);
      root.style.setProperty('--ui-panel-border', adjustHexLightness(box, isLightBox ? -28 : 34));
    } else {
      root.classList.remove('ui-custom-panel');
      root.style.removeProperty('--ui-panel');
      root.style.removeProperty('--ui-panel-border');
    }

    if (btn) {
      const [r, g, b] = hexToRgb(btn);
      const isLightBtn = 0.299 * r + 0.587 * g + 0.114 * b > 155;
      root.classList.add('ui-custom-btn');
      root.style.setProperty('--ui-accent', btn);
      root.style.setProperty('--ui-accent-text', getContrastText(btn));
      root.style.setProperty('--ui-accent-hover', adjustHexLightness(btn, isLightBtn ? -22 : 26));
      root.style.setProperty('--ui-accent-soft', `rgba(${r}, ${g}, ${b}, 0.24)`);
    } else {
      root.classList.remove('ui-custom-btn');
      root.style.removeProperty('--ui-accent');
      root.style.removeProperty('--ui-accent-text');
      root.style.removeProperty('--ui-accent-hover');
      root.style.removeProperty('--ui-accent-soft');
    }

    if (txt) {
      const [r, g, b] = hexToRgb(txt);
      root.classList.add('ui-custom-text');
      root.style.setProperty('--ui-text', txt);
      root.style.setProperty('--ui-text-muted', `rgba(${r}, ${g}, ${b}, 0.68)`);
    } else {
      root.classList.remove('ui-custom-text');
      root.style.removeProperty('--ui-text');
      root.style.removeProperty('--ui-text-muted');
    }

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(
          UI_CUSTOM_STORAGE_KEY,
          JSON.stringify({ boxColor: box, buttonColor: btn, bgColor: bg, textColor: txt }),
        );
      } catch {
        // ignore storage quota errors
      }
    }
  }, [uiCustomColors]);

  const [activePage, setActivePage] = useState<PageView>('tools');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [backendUrl, setBackendUrl] = useState<string>(getInitialBackendUrl);

  useEffect(() => {
    if (activePage !== 'fixes') return;
    const base = (backendUrl || '').replace(/\/+$/, '');
    let cancelled = false;
    fetch(`${base}/api/system/npm-update/status`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        running?: boolean;
        task?: 'update' | 'setup' | 'install_legacy' | 'build' | 'git_update' | null;
        status?: 'idle' | 'running' | 'done' | 'error';
        message?: string;
        output?: string;
        missingPackages?: string[];
      } | null) => {
        if (cancelled || !data) return;
        const running = Boolean(data.running);
        npmUpdatePrevRunningRef.current = running;
        setNpmUpdateState({
          running,
          task: data.task ?? null,
          status: data.status || (running ? 'running' : 'idle'),
          message: typeof data.message === 'string' ? data.message : '',
          output: typeof data.output === 'string' ? data.output : '',
          missingPackages: Array.isArray(data.missingPackages) ? data.missingPackages : [],
        });
      })
      .catch(() => {
        // ignore initial status fetch errors
      });
    return () => {
      cancelled = true;
    };
  }, [activePage, backendUrl]);
  const [serverDraft, setServerDraft] = useState<string>(getInitialBackendUrl);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [serverError, setServerError] = useState('');

  // Desktop PWA Install & Online state
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isAppInstalled, setIsAppInstalled] = useState(false);
  const [isIOSDevice, setIsIOSDevice] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  // Socket & WhatsApp state
  const socketRef = useRef<Socket | null>(null);
  const activeScanTypeRef = useRef<ScanType>(null);
  const [onlineCount, setOnlineCount] = useState(0);
  const [isSocketConnected, setIsSocketConnected] = useState(false);
  const [engineAvailable, setEngineAvailable] = useState<boolean | null>(null);
  const [isWhatsAppReady, setIsWhatsAppReady] = useState(false);
  const [connectionLabel, setConnectionLabel] = useState('Menghubungkan...');
  const [connectionTone, setConnectionTone] = useState<'ready' | 'pending' | 'error'>('pending');
  const [qrCodeUrl, setQrCodeUrl] = useState<string | null>(null);
  const [qrBroken, setQrBroken] = useState(false);
  const [linkMethod, setLinkMethod] = useState<'qr' | 'phone'>('qr');
  const [pairingPhone, setPairingPhone] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingLoading, setPairingLoading] = useState(false);
  const [pairingError, setPairingError] = useState('');
  const [pairingRequestedAt, setPairingRequestedAt] = useState<number | null>(null);
  const [pairingClockNow, setPairingClockNow] = useState<number>(() => Date.now());
  const [statusMessage, setStatusMessage] = useState('Menghubungkan ke server Socket.IO...');

  // Global scan state
  const [isScanActive, setIsScanActive] = useState(false);
  const [isScanningPaused, setIsScanningPaused] = useState(false);
  const [isScanFailoverWaiting, setIsScanFailoverWaiting] = useState(false);
  const [activeScanType, setActiveScanType] = useState<ScanType>(null);
  const [generalNotice, setGeneralNotice] = useState<Notice | null>(null);

  // Floating Facebook-style toast notifications (auto-dismiss after 5s) + persistent Header Notification & Error Log
  const NOTIF_LOG_STORAGE_KEY = 'wantap_notif_log_v1';
  const [toasts, setToasts] = useState<FloatingToast[]>([]);
  const [notifLog, setNotifLog] = useState<NotifLogEntry[]>(() => {
    try {
      const raw = localStorage.getItem(NOTIF_LOG_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((x) => x && typeof x.message === 'string' && typeof x.title === 'string')
        .slice(0, 150)
        .map((x, idx) => ({
          id: typeof x.id === 'number' ? x.id : Date.now() - idx,
          type:
            x.type === 'success' || x.type === 'warning' || x.type === 'error'
              ? x.type
              : 'info',
          title: String(x.title).slice(0, 80),
          message: String(x.message).slice(0, 600),
          timestamp: typeof x.timestamp === 'number' ? x.timestamp : Date.now(),
          read: Boolean(x.read),
        }));
    } catch {
      return [];
    }
  });
  const [notifPanelOpen, setNotifPanelOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');
  const notifPanelOpenRef = useRef(false);
  notifPanelOpenRef.current = notifPanelOpen;

  const toastSeqRef = useRef(Date.now());
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const lastToastDedupRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const toastDefaultTitlesRef = useRef({
    success: 'Berhasil',
    info: 'Pemberitahuan',
    warning: 'Perbaikan Otomatis',
    error: 'Terjadi Kesalahan',
  });
  toastDefaultTitlesRef.current = {
    success: t.toastDefaultTitleSuccess,
    info: t.toastDefaultTitleInfo,
    warning: t.toastDefaultTitleWarning,
    error: t.toastDefaultTitleError,
  };

  useEffect(() => {
    try {
      localStorage.setItem(NOTIF_LOG_STORAGE_KEY, JSON.stringify(notifLog.slice(0, 150)));
    } catch {
      // ignore storage quota errors
    }
  }, [notifLog]);

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (type: FloatingToast['type'], message: string, title?: string) => {
      const cleanMsg = String(message || '').trim();
      if (!cleanMsg) return;
      const dedupKey = `${type}:${cleanMsg}`;
      const now = Date.now();
      if (lastToastDedupRef.current.key === dedupKey && now - lastToastDedupRef.current.at < 2500) {
        return;
      }
      lastToastDedupRef.current = { key: dedupKey, at: now };
      toastSeqRef.current += 1;
      const id = toastSeqRef.current;
      const resolvedTitle = title?.trim() || toastDefaultTitlesRef.current[type];

      setNotifLog((prev) => [
        {
          id,
          type,
          title: resolvedTitle,
          message: cleanMsg,
          timestamp: now,
          read: notifPanelOpenRef.current,
        },
        ...prev,
      ].slice(0, 150));

      setToasts((prev) => {
        const next = [...prev, { id, type, title: resolvedTitle, message: cleanMsg }];
        if (next.length > 5) {
          const evicted = next.slice(0, next.length - 5);
          for (const e of evicted) {
            const tm = toastTimersRef.current.get(e.id);
            if (tm !== undefined) {
              window.clearTimeout(tm);
              toastTimersRef.current.delete(e.id);
            }
          }
          return next.slice(next.length - 5);
        }
        return next;
      });
      const timerId = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 5000);
      toastTimersRef.current.set(id, timerId);
    },
    [],
  );

  const unreadNotifCount = useMemo(() => notifLog.filter((n) => !n.read).length, [notifLog]);
  const errorNotifCount = useMemo(() => notifLog.filter((n) => n.type === 'error').length, [notifLog]);
  const warningNotifCount = useMemo(() => notifLog.filter((n) => n.type === 'warning').length, [notifLog]);
  const infoNotifCount = useMemo(
    () => notifLog.filter((n) => n.type === 'info' || n.type === 'success').length,
    [notifLog],
  );
  const filteredNotifLog = useMemo(() => {
    if (notifFilter === 'error') return notifLog.filter((n) => n.type === 'error');
    if (notifFilter === 'warning') return notifLog.filter((n) => n.type === 'warning');
    if (notifFilter === 'info') return notifLog.filter((n) => n.type === 'info' || n.type === 'success');
    return notifLog;
  }, [notifLog, notifFilter]);

  const openNotifPanel = useCallback(() => {
    setNotifPanelOpen(true);
    setNotifLog((prev) => (prev.some((n) => !n.read) ? prev.map((n) => ({ ...n, read: true })) : prev));
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const tm of timers.values()) {
        window.clearTimeout(tm);
      }
      timers.clear();
    };
  }, []);

  // Instant scan state
  const [instantInput, setInstantInput] = useState('+6281234567890\n08765432100\n00628111222333');
  const [instantScanPct, setInstantScanPct] = useState(0);
  const [instantScanProcessed, setInstantScanProcessed] = useState(0);
  const [instantScanTotal, setInstantScanTotal] = useState(0);
  const [instantScanProgressText, setInstantScanProgressText] = useState('');
  const [instantFoundWithPhoto, setInstantFoundWithPhoto] = useState<string[]>([]);
  const [instantFoundWithoutPhoto, setInstantFoundWithoutPhoto] = useState<string[]>([]);
  const [instantNotFound, setInstantNotFound] = useState<string[]>([]);
  const [instantRows, setInstantRows] = useState<ScanRow[]>([]);
  const [instantNotice, setInstantNotice] = useState<Notice | null>(null);
  const [formattedPreview, setFormattedPreview] = useState<FormattedPreviewRow[]>([]);
  const [brokenPics, setBrokenPics] = useState<Record<string, boolean>>({});
  const instantSectionRef = useRef<HTMLElement | null>(null);

  // Mass scan state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [scanPct, setScanPct] = useState(0);
  const [massScanProcessed, setMassScanProcessed] = useState(0);
  const [massScanTotal, setMassScanTotal] = useState(0);
  const [scanProgressText, setScanProgressText] = useState('');
  const [massFoundWithPhoto, setMassFoundWithPhoto] = useState<string[]>([]);
  const [massFoundWithoutPhoto, setMassFoundWithoutPhoto] = useState<string[]>([]);
  const [massNotFound, setMassNotFound] = useState<string[]>([]);
  const [massRows, setMassRows] = useState<ScanRow[]>([]);

  // Profile search state
  const [searchPhone, setSearchPhone] = useState('');
  const [searchError, setSearchError] = useState('');
  const [searchNotice, setSearchNotice] = useState<Notice | null>(null);
  const [profileResult, setProfileResult] = useState<{
    isRegistered: boolean;
    profilePicUrl: string | null;
    formattedNumber: string;
    jid: string | null;
    displayName: string | null;
    pushname: string | null;
    savedName: string | null;
    shortName: string | null;
    verifiedName: string | null;
    verifiedLevel: number | null;
    about: string | null;
    aboutUpdatedAt: number | null;
    isBusiness: boolean;
    isEnterprise: boolean;
    isMyContact: boolean;
    isBlocked: boolean;
    commonGroupsCount: number | null;
    businessProfile: {
      description: string | null;
      category: string | null;
      labels: string[];
      businessHours: ParsedBusinessHours | null;
      email: string | null;
      websites: string[];
      address: string | null;
    } | null;
  } | null>(null);
  const [profilePicBroken, setProfilePicBroken] = useState(false);

  // Local generator state
  const [localPrefix, setLocalPrefix] = useState('+6281');
  const [hlrCode, setHlrCode] = useState('23');
  const [localStart, setLocalStart] = useState('1000000');
  const [localEnd, setLocalEnd] = useState('1000050');
  const [provinceQuery, setProvinceQuery] = useState('');
  const [localOutput, setLocalOutput] = useState('');
  const [localCount, setLocalCount] = useState(0);
  const [localNotice, setLocalNotice] = useState<Notice | null>(null);

  // International generator state
  const [countryCode, setCountryCode] = useState('62');
  const [intStart, setIntStart] = useState('8120000000');
  const [intEnd, setIntEnd] = useState('8120000050');
  const [countryQuery, setCountryQuery] = useState('');
  const [intOutput, setIntOutput] = useState('');
  const [intCount, setIntCount] = useState(0);
  const [intNotice, setIntNotice] = useState<Notice | null>(null);

  // Bulk send state (max 10 numbers, sequential)
  const [sendNumbersInput, setSendNumbersInput] = useState('');
  const [sendMessageText, setSendMessageText] = useState('');
  const [sendDelaySeconds, setSendDelaySeconds] = useState<number>(3);
  const [isSending, setIsSending] = useState(false);
  const [sendRows, setSendRows] = useState<BulkSendRow[]>([]);
  const [sendTotal, setSendTotal] = useState(0);
  const [sendDoneCount, setSendDoneCount] = useState(0);
  const [sendNotice, setSendNotice] = useState<Notice | null>(null);

  // Multi-session state (up to 5 WhatsApp sessions)
  const [sessions, setSessions] = useState<SessionSnapshot[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('session-1');
  const activeSessionIdRef = useRef<string>('session-1');
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);
  const [wizardMode, setWizardMode] = useState<'send' | 'add_group' | 'create_group'>('send');
  const [wizardGroups, setWizardGroups] = useState<Array<{ id: string; name: string; participantCount: number }>>([]);
  const [wizardGroupsLoading, setWizardGroupsLoading] = useState(false);
  const [wizardGroupsError, setWizardGroupsError] = useState('');
  const [wizardGroupSearch, setWizardGroupSearch] = useState('');
  const [wizardSelectedGroupId, setWizardSelectedGroupId] = useState('');
  const [wizardNewGroupTitle, setWizardNewGroupTitle] = useState('');
  const [wizardGroupBusy, setWizardGroupBusy] = useState(false);
  const [wizardGroupProgress, setWizardGroupProgress] = useState<{ current: number; total: number } | null>(null);
  const [wizardGroupResult, setWizardGroupResult] = useState<{
    ok: boolean;
    mode: 'add' | 'create';
    groupName?: string;
    error?: string;
    results: Array<{ number: string; status: 'success' | 'exists' | 'error'; message: string }>;
  } | null>(null);
  const [sessionLinkTab, setSessionLinkTab] = useState<Record<string, 'qr' | 'phone'>>({});
  const [sessionPairPhones, setSessionPairPhones] = useState<Record<string, string>>({});
  const [sessionPairLoading, setSessionPairLoading] = useState<Record<string, boolean>>({});
  const [sessionPairError, setSessionPairError] = useState<Record<string, string>>({});
  const [sessionEditingId, setSessionEditingId] = useState<string | null>(null);
  const [sessionLabelDraft, setSessionLabelDraft] = useState('');
  const [openSessionDropdownId, setOpenSessionDropdownId] = useState<string | null>(null);
  const [contactsExportLoading, setContactsExportLoading] = useState(false);
  const [sessionsNotice, setSessionsNotice] = useState<Notice | null>(null);
  const [proxyOpenMap, setProxyOpenMap] = useState<Record<string, boolean>>({});
  const [proxyDraftMap, setProxyDraftMap] = useState<
    Record<
      string,
      {
        protocol: ProxyProtocol;
        host: string;
        port: string;
        username: string;
        password: string;
      }
    >
  >({});
  const [ipCheckingMap, setIpCheckingMap] = useState<Record<string, boolean>>({});
  const [systemMetrics, setSystemMetrics] = useState<SystemMetricsPayload | null>(null);
  const [linkPreviewCache, setLinkPreviewCache] = useState<Record<string, MessageLinkPreview>>({});
  const linkPreviewInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (generalNotice?.text) pushToast(generalNotice.type, generalNotice.text);
  }, [generalNotice, pushToast]);
  useEffect(() => {
    if (instantNotice?.text) pushToast(instantNotice.type, instantNotice.text);
  }, [instantNotice, pushToast]);
  useEffect(() => {
    if (searchNotice?.text) pushToast(searchNotice.type, searchNotice.text);
  }, [searchNotice, pushToast]);
  useEffect(() => {
    if (localNotice?.text) pushToast(localNotice.type, localNotice.text);
  }, [localNotice, pushToast]);
  useEffect(() => {
    if (intNotice?.text) pushToast(intNotice.type, intNotice.text);
  }, [intNotice, pushToast]);
  useEffect(() => {
    if (sendNotice?.text) pushToast(sendNotice.type, sendNotice.text);
  }, [sendNotice, pushToast]);
  useEffect(() => {
    if (sessionsNotice?.text) pushToast(sessionsNotice.type, sessionsNotice.text);
  }, [sessionsNotice, pushToast]);
  const [pingRefreshing, setPingRefreshing] = useState(false);

  // Fixes view state
  const [fixFilter, setFixFilter] = useState<FileFilter>('semua');
  const [fixedFiles, setFixedFiles] = useState<FileMeta[]>([]);
  const [selectedFileCode, setSelectedFileCode] = useState<StandaloneName>('server.js');
  const [codeContent, setCodeContent] = useState('');
  const [loadingCode, setLoadingCode] = useState(false);

  // Copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Confirm modal
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    destructive: boolean;
    onConfirm: () => void;
  }>({
    open: false,
    title: '',
    description: '',
    confirmLabel: 'Lanjutkan',
    destructive: true,
    onConfirm: () => {},
  });

  // Floating photo preview modal with Next/Back gallery support
  const [previewGallery, setPreviewGallery] = useState<PhotoPreviewState | null>(null);

  // WhatsApp Inbox (Pesan Masuk) state
  const [inboxChats, setInboxChats] = useState<InboxChat[]>([]);
  const [inboxLoadingChats, setInboxLoadingChats] = useState(false);
  const [inboxLoadProgress, setInboxLoadProgress] = useState<{
    percent: number;
    message: string;
    current: number;
    total: number;
  }>({ percent: 0, message: 'Menyiapkan WhatsApp Web...', current: 0, total: 0 });
  const [inboxRecovering, setInboxRecovering] = useState(false);
  const [inboxRetryCount, setInboxRetryCount] = useState(0);
  const inboxRetryCountRef = useRef(0);
  const inboxRetryTimerRef = useRef<number | null>(null);
  const clearInboxAutoRetry = useCallback(() => {
    if (inboxRetryTimerRef.current !== null) {
      window.clearTimeout(inboxRetryTimerRef.current);
      inboxRetryTimerRef.current = null;
    }
    inboxRetryCountRef.current = 0;
    setInboxRetryCount(0);
    setInboxRecovering(false);
  }, []);
  useEffect(() => {
    return () => {
      if (inboxRetryTimerRef.current !== null) {
        window.clearTimeout(inboxRetryTimerRef.current);
        inboxRetryTimerRef.current = null;
      }
    };
  }, []);
  const [showInboxNewChatBar, setShowInboxNewChatBar] = useState(false);
  const [inboxError, setInboxError] = useState('');
  useEffect(() => {
    if (inboxError) {
      pushToast(
        /memulihkan otomatis|memperbaiki koneksi|sementara|mencoba memuat ulang/i.test(inboxError) ? 'warning' : 'error',
        inboxError,
        'Pesan Masuk',
      );
    }
  }, [inboxError, pushToast]);
  const [inboxSearchQuery, setInboxSearchQuery] = useState('');
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread' | 'groups' | 'calls' | 'stories'>('all');
  const [inboxCalls, setInboxCalls] = useState<InboxCallLogEntry[]>([]);
  const [inboxLoadingCalls, setInboxLoadingCalls] = useState(false);
  const [inboxFabTab, setInboxFabTab] = useState<'contacts' | 'add' | 'group'>('contacts');
  const [inboxContacts, setInboxContacts] = useState<InboxContact[]>([]);
  const [inboxLoadingContacts, setInboxLoadingContacts] = useState(false);
  const [inboxContactSearch, setInboxContactSearch] = useState('');
  const [inboxContactsError, setInboxContactsError] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [savingContact, setSavingContact] = useState(false);
  const [saveContactMsg, setSaveContactMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const saveAndChatAfterRef = useRef(false);
  const [newGroupTitle, setNewGroupTitle] = useState('');
  const [newGroupSelectedPhones, setNewGroupSelectedPhones] = useState<string[]>([]);
  const [newGroupManualPhone, setNewGroupManualPhone] = useState('');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [createGroupMsg, setCreateGroupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [inboxStories, setInboxStories] = useState<InboxStoryGroup[]>([]);
  const [inboxLoadingStories, setInboxLoadingStories] = useState(false);
  const [inboxStoriesError, setInboxStoriesError] = useState('');
  const [inboxMaximized, setInboxMaximized] = useState(false);
  const [activeStoryGroupIdx, setActiveStoryGroupIdx] = useState<number | null>(null);
  const [activeStoryItemIdx, setActiveStoryItemIdx] = useState(0);
  const [storyPaused, setStoryPaused] = useState(false);
  const [storyViewedIds, setStoryViewedIds] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('wantap_viewed_story_ids_session-1');
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return {};
      const map: Record<string, boolean> = {};
      for (const id of parsed.slice(-600)) {
        if (typeof id === 'string' && id) map[id] = true;
      }
      return map;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(`wantap_viewed_story_ids_${activeSessionId}`);
      if (!raw) {
        setStoryViewedIds({});
        return;
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        setStoryViewedIds({});
        return;
      }
      const map: Record<string, boolean> = {};
      for (const id of parsed.slice(-600)) {
        if (typeof id === 'string' && id) map[id] = true;
      }
      setStoryViewedIds(map);
    } catch {
      setStoryViewedIds({});
    }
  }, [activeSessionId]);
  const [groupContactSearch, setGroupContactSearch] = useState('');
  const [storyMediaCache, setStoryMediaCache] = useState<
    Record<string, { loading: boolean; dataUrl?: string; mimetype?: string; error?: string }>
  >({});
  const [inboxOpenPhone, setInboxOpenPhone] = useState('');
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [activeChatInfo, setActiveChatInfo] = useState<InboxChat | null>(null);
  const [inboxMessages, setInboxMessages] = useState<InboxMessage[]>([]);
  const [inboxLoadingMessages, setInboxLoadingMessages] = useState(false);
  const [inboxHasMore, setInboxHasMore] = useState(false);
  const [inboxLimit, setInboxLimit] = useState(40);
  const [inboxReplyText, setInboxReplyText] = useState('');
  const [inboxReplyTarget, setInboxReplyTarget] = useState<InboxMessage | null>(null);
  const [inboxSendingReply, setInboxSendingReply] = useState(false);
  const [stagedAttachment, setStagedAttachment] = useState<StagedAttachment | null>(null);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiCategory, setEmojiCategory] = useState<'smileys' | 'people' | 'animals' | 'food' | 'activities' | 'travel' | 'objects' | 'symbols'>('smileys');
  const [emojiSearchQuery, setEmojiSearchQuery] = useState('');
  const emojiPickerRef = useRef<HTMLDivElement | null>(null);
  const emojiButtonRef = useRef<HTMLButtonElement | null>(null);
  const inboxReplyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [inboxMediaMap, setInboxMediaMap] = useState<Record<string, InboxMediaItem>>({});
  const [brokenAvatarMap, setBrokenAvatarMap] = useState<Record<string, boolean>>({});
  const [mobileShowChatPanel, setMobileShowChatPanel] = useState(false);
  const [chatPresenceMap, setChatPresenceMap] = useState<Record<string, PresenceInfo>>({});
  const [isDraggingMedia, setIsDraggingMedia] = useState(false);
  const dragCounterRef = useRef(0);
  const [messageInfoModal, setMessageInfoModal] = useState<MessageInfoModalState | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const activePageRef = useRef<PageView>('tools');
  const inboxEndRef = useRef<HTMLDivElement | null>(null);
  const skipAutoScrollRef = useRef(false);
  const inboxMediaMapRef = useRef<Record<string, InboxMediaItem>>({});
  const attachImageInputRef = useRef<HTMLInputElement | null>(null);
  const attachVideoInputRef = useRef<HTMLInputElement | null>(null);
  const attachAudioInputRef = useRef<HTMLInputElement | null>(null);
  const attachDocInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingDiscardRef = useRef(false);

  useEffect(() => {
    activeScanTypeRef.current = activeScanType;
  }, [activeScanType]);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    activePageRef.current = activePage;
  }, [activePage]);

  useEffect(() => {
    inboxMediaMapRef.current = inboxMediaMap;
  }, [inboxMediaMap]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current !== null) {
        window.clearInterval(recordingTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        recordingDiscardRef.current = true;
        mediaRecorderRef.current.stop();
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  const currentPreviewItem = previewGallery
    ? previewGallery.items[previewGallery.index] ?? null
    : null;

  const openPhotoPreview = useCallback((items: PhotoPreviewItem[], startIndex = 0) => {
    if (!items.length) return;
    const bounded = Math.min(Math.max(0, startIndex), items.length - 1);
    setPreviewGallery({ items, index: bounded });
  }, []);

  const stepPhotoPreview = useCallback((delta: number) => {
    setPreviewGallery((prev) => {
      if (!prev || prev.items.length <= 1) return prev;
      const nextIdx = (prev.index + delta + prev.items.length) % prev.items.length;
      return { ...prev, index: nextIdx };
    });
  }, []);

  useEffect(() => {
    if (!previewGallery) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewGallery(null);
      } else if (e.key === 'ArrowLeft' && previewGallery.items.length > 1) {
        e.preventDefault();
        stepPhotoPreview(-1);
      } else if (e.key === 'ArrowRight' && previewGallery.items.length > 1) {
        e.preventDefault();
        stepPhotoPreview(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewGallery, stepPhotoPreview]);

  // Auto-load chat list & call logs when opening Pesan Masuk tab
  useEffect(() => {
    if (activePage === 'inbox' && isSocketConnected && isWhatsAppReady && socketRef.current) {
      clearInboxAutoRetry();
      setInboxLoadingChats(true);
      setInboxLoadProgress({
        percent: 8,
        message: 'Menghubungkan ke sesi WhatsApp...',
        current: 0,
        total: 0,
      });
      setInboxError('');
      socketRef.current.emit('inbox_get_chats');
      setInboxLoadingCalls(true);
      socketRef.current.emit('inbox_get_calls');
      // Preload kontak & story di background agar pencarian nama & story terasa instan
      socketRef.current.emit('inbox_get_contacts');
      socketRef.current.emit('inbox_get_stories', { force: true });
    } else if (activePage !== 'inbox') {
      clearInboxAutoRetry();
    }
  }, [activePage, activeSessionId, isSocketConnected, isWhatsAppReady, clearInboxAutoRetry]);

  // Close mobile dropdown menu, emoji picker, and modals on outside click or Escape
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (mobileMenuOpen && mobileMenuRef.current && !mobileMenuRef.current.contains(target)) {
        setMobileMenuOpen(false);
      }
      if (
        showEmojiPicker &&
        emojiPickerRef.current &&
        !emojiPickerRef.current.contains(target) &&
        (!emojiButtonRef.current || !emojiButtonRef.current.contains(target))
      ) {
        setShowEmojiPicker(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
        setMessageInfoModal(null);
        setShowEmojiPicker(false);
        setShowAttachMenu(false);
        setInboxMaximized(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [mobileMenuOpen, showEmojiPicker]);

  // Insert selected emoji at current cursor position in inbox composer textarea
  const handleInsertEmoji = useCallback((emojiChar: string) => {
    const textarea = inboxReplyInputRef.current;
    if (!textarea) {
      setInboxReplyText((prev) => prev + emojiChar);
      return;
    }
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? 0;
    setInboxReplyText((prev) => {
      const safeStart = Math.min(start, prev.length);
      const safeEnd = Math.min(end, prev.length);
      return prev.slice(0, safeStart) + emojiChar + prev.slice(safeEnd);
    });
    // Restore focus and place cursor after inserted emoji
    window.requestAnimationFrame(() => {
      if (inboxReplyInputRef.current) {
        inboxReplyInputRef.current.focus();
        const nextPos = start + emojiChar.length;
        inboxReplyInputRef.current.setSelectionRange(nextPos, nextPos);
      }
    });
  }, []);

  // Filter emojis based on active category or search query
  const filteredEmojis = useMemo(() => {
    const q = emojiSearchQuery.trim().toLowerCase();
    if (!q) {
      const activeCat = EMOJI_CATEGORIES.find((c) => c.id === emojiCategory) || EMOJI_CATEGORIES[0];
      return { isSearch: false, list: activeCat.emojis, titleKey: activeCat.titleKey };
    }
    const results: Array<{ char: string; name: string; keywords: string[] }> = [];
    const seen = new Set<string>();
    for (const cat of EMOJI_CATEGORIES) {
      for (const item of cat.emojis) {
        if (seen.has(item.char)) continue;
        const match =
          item.char === q ||
          item.name.toLowerCase().includes(q) ||
          item.keywords.some((kw) => kw.toLowerCase().includes(q));
        if (match) {
          seen.add(item.char);
          results.push(item);
        }
      }
    }
    return { isSearch: true, list: results, titleKey: null };
  }, [emojiSearchQuery, emojiCategory]);

  // Live refresh presence (online / terakhir aktif) while a 1-on-1 chat is open
  useEffect(() => {
    if (
      activePage !== 'inbox' ||
      !activeChatId ||
      activeChatId.endsWith('@g.us') ||
      !isSocketConnected ||
      !isWhatsAppReady ||
      !socketRef.current
    ) {
      return;
    }
    const quickTimer = window.setTimeout(() => {
      if (socketRef.current && isSocketConnected && isWhatsAppReady && activeChatIdRef.current) {
        socketRef.current.emit('inbox_get_presence', { chatId: activeChatIdRef.current });
      }
    }, 1800);
    const timer = window.setInterval(() => {
      if (socketRef.current && isSocketConnected && isWhatsAppReady && activeChatIdRef.current) {
        socketRef.current.emit('inbox_get_presence', { chatId: activeChatIdRef.current });
      }
    }, 8000);
    return () => {
      window.clearTimeout(quickTimer);
      window.clearInterval(timer);
    };
  }, [activePage, activeChatId, isSocketConnected, isWhatsAppReady]);

  // Scroll to bottom on new messages in open chat
  useEffect(() => {
    if (activePage !== 'inbox') return;
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    inboxEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [inboxMessages, activeChatId, activePage]);

  // Auto-request image & sticker media when messages load (videos load on click or auto if requested)
  useEffect(() => {
    if (activePage !== 'inbox' || !isSocketConnected || !isWhatsAppReady || !socketRef.current) return;
    const pendingImages = inboxMessages.filter(
      (m) =>
        m.hasMedia &&
        (m.type === 'image' || m.type === 'sticker') &&
        !inboxMediaMapRef.current[m.id],
    );
    if (pendingImages.length === 0) return;
    const batch = pendingImages.slice(-12);
    setInboxMediaMap((prev) => {
      const next = { ...prev };
      batch.forEach((m) => {
        if (!next[m.id]) next[m.id] = { loading: true };
      });
      return next;
    });
    batch.forEach((m) => {
      socketRef.current?.emit('inbox_get_media', { chatId: m.chatId, messageId: m.id });
    });
  }, [inboxMessages, activePage, isSocketConnected, isWhatsAppReady]);

  // Tutup dropdown pilih sesi jika klik di luar atau menekan Escape
  useEffect(() => {
    if (!openSessionDropdownId) return;
    const handleDocClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest('[data-session-dropdown-root]')) return;
      setOpenSessionDropdownId(null);
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpenSessionDropdownId(null);
    };
    document.addEventListener('mousedown', handleDocClick);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleDocClick);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [openSessionDropdownId]);

  // Listen for PWA desktop install events and network status
  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsAppInstalled(standalone);
    setIsIOSDevice(/iphone|ipad|ipod/i.test(window.navigator.userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsAppInstalled(true);
      setDeferredInstallPrompt(null);
      setInstallGuideOpen(false);
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredInstallPrompt) {
      await deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsAppInstalled(true);
        setDeferredInstallPrompt(null);
      }
      return;
    }
    setInstallGuideOpen(true);
  };

  // Connect Socket.IO
  useEffect(() => {
    setIsSocketConnected(false);
    setIsWhatsAppReady(false);
    setEngineAvailable(null);
    setQrCodeUrl(null);
    setQrBroken(false);
    setConnectionLabel('Menghubungkan...');
    setConnectionTone('pending');
    setStatusMessage(`Menghubungkan ke ${backendUrl}...`);

    const socket = io(backendUrl, {
      reconnectionAttempts: 5,
      timeout: 8000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setIsSocketConnected(true);
      setGeneralNotice(null);
    });

    socket.on('connect_error', () => {
      setIsSocketConnected(false);
      setIsWhatsAppReady(false);
      setEngineAvailable(null);
      setConnectionLabel('Gagal Terhubung');
      setConnectionTone('error');
      setStatusMessage(
        `Tidak dapat terhubung ke server ${backendUrl}. Pastikan server Node.js berjalan dan URL sudah benar.`,
      );
    });

    socket.on('disconnect', () => {
      setIsSocketConnected(false);
      setIsWhatsAppReady(false);
      setIsScanActive(false);
      setIsScanningPaused(false);
      setActiveScanType(null);
      setIsSending(false);
      setConnectionLabel('Terputus');
      setConnectionTone('error');
      setStatusMessage('Koneksi Socket.IO terputus dari server.');
    });

    socket.on('client_count_update', (data: { count?: number }) => {
      if (typeof data?.count === 'number') {
        setOnlineCount(data.count);
      }
    });

    socket.on(
      'engine_status',
      (data: { engineAvailable?: boolean; status?: string; message?: string }) => {
        const available = data?.engineAvailable !== false;
        setEngineAvailable(available);
        setIsWhatsAppReady(false);
        setQrCodeUrl(null);
        setConnectionTone(available ? 'pending' : 'error');
        setConnectionLabel(
          available
            ? data?.status === 'initializing'
              ? 'Menyiapkan WhatsApp...'
              : 'Menunggu Koneksi'
            : 'Engine Lokal Diperlukan',
        );
        setStatusMessage(data?.message || 'Menunggu inisialisasi klien WhatsApp...');
      },
    );

    socket.on('qr_code', (data: { qrCodeUrl?: string }) => {
      setEngineAvailable(true);
      setIsWhatsAppReady(false);
      setQrBroken(false);
      setQrCodeUrl(getSafeQrSrc(data?.qrCodeUrl));
      setConnectionLabel('Menunggu Pindai QR');
      setConnectionTone('pending');
      setStatusMessage(
        'Buka WhatsApp di ponsel Anda, pilih Perangkat Tertaut, lalu pindai QR Code.',
      );
    });

    socket.on('pairing_code', (data: { code?: string; phoneNumber?: string; pairingRequestedAt?: number | null }) => {
      setPairingLoading(false);
      setPairingError('');
      const cleanCode = String(data?.code || '').trim();
      if (cleanCode) {
        setPairingCode(cleanCode);
        setPairingRequestedAt(
          typeof data?.pairingRequestedAt === 'number' && data.pairingRequestedAt > 0
            ? data.pairingRequestedAt
            : Date.now(),
        );
        setLinkMethod('phone');
        pushToast('success', `Kode tautan WhatsApp siap: ${cleanCode}`, 'Kode Tautan Siap');
      }
    });

    socket.on('pairing_code_error', (data: { message?: string }) => {
      setPairingLoading(false);
      const errMsg = data?.message || 'Gagal meminta kode tautan WhatsApp.';
      setPairingError(errMsg);
      pushToast('error', errMsg, 'Gagal Membuat Kode');
    });

    socket.on(
      'sessions_update',
      (data: { activeSessionId?: string; sessions?: SessionSnapshot[] }) => {
        const nextActiveId =
          typeof data?.activeSessionId === 'string' && data.activeSessionId
            ? data.activeSessionId
            : activeSessionIdRef.current;
        if (typeof data?.activeSessionId === 'string' && data.activeSessionId) {
          if (data.activeSessionId !== activeSessionIdRef.current) {
            activeSessionIdRef.current = data.activeSessionId;
            setInboxChats([]);
            setInboxMessages([]);
            setActiveChatId(null);
            setActiveChatInfo(null);
            setInboxCalls([]);
            setInboxStories([]);
            setInboxStoriesError('');
            setStoryMediaCache({});
            setActiveStoryGroupIdx(null);
            setInboxContacts([]);
            setInboxMediaMap({});
            setWizardGroups([]);
            setWizardSelectedGroupId('');
            setWizardGroupResult(null);
          }
          setActiveSessionId(data.activeSessionId);
        }
        if (Array.isArray(data?.sessions)) {
          setSessions(
            data.sessions.map((s) => ({
              ...s,
              qrCodeUrl: s?.isReady ? null : getSafeQrSrc(s?.qrCodeUrl),
            })),
          );
          const activeSnap = data.sessions.find((s) => s.id === nextActiveId);
          if (activeSnap) {
            if (typeof activeSnap.pairingRequestedAt === 'number' && activeSnap.pairingRequestedAt > 0) {
              setPairingRequestedAt(activeSnap.pairingRequestedAt);
            } else if (activeSnap.isReady) {
              setPairingRequestedAt(null);
            }
          }
        }
        setPingRefreshing(false);
        setIpCheckingMap({});
      },
    );

    socket.on('system_metrics', (payload: SystemMetricsPayload) => {
      if (payload && typeof payload === 'object') {
        setSystemMetrics(payload);
      }
    });

    socket.on(
      'saved_contacts_result',
      (data: {
        ok?: boolean;
        sessionId?: string;
        label?: string;
        total?: number;
        txtContent?: string;
        error?: string;
      }) => {
        setContactsExportLoading(false);
        if (!data?.ok) {
          setSessionsNotice({
            type: 'error',
            text: data?.error || 'Gagal mengambil kontak tersimpan dari HP.',
          });
          return;
        }
        const total = Number(data.total || 0);
        const txtContent = typeof data.txtContent === 'string' ? data.txtContent : '';
        if (total === 0 || !txtContent.trim()) {
          setSessionsNotice({
            type: 'error',
            text: 'Tidak ada nomor kontak tersimpan yang ditemukan pada sesi ini.',
          });
          return;
        }
        const blob = new Blob([txtContent], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kontak-whatsapp-${data.sessionId || 'session'}.txt`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        setSessionsNotice({
          type: 'success',
          text: `Berhasil mengunduh ${total} nomor kontak tersimpan (${data.label || data.sessionId}) sebagai file .txt.`,
        });
      },
    );

    socket.on('session_qr', (data: { sessionId?: string; qrCodeUrl?: string }) => {
      const sid = String(data?.sessionId || '');
      if (!sid) return;
      const safeQr = getSafeQrSrc(data?.qrCodeUrl);
      setSessions((prev) =>
        prev.map((s) => (s.id === sid && !s.isReady ? { ...s, qrCodeUrl: safeQr, status: 'qr', isReady: false } : s)),
      );
    });

    socket.on(
      'session_pairing_code',
      (data: { sessionId?: string; code?: string; phoneNumber?: string; pairingRequestedAt?: number | null }) => {
        const sid = String(data?.sessionId || '');
        if (!sid) return;
        const cleanCode = String(data?.code || '').trim();
        const reqTs =
          typeof data?.pairingRequestedAt === 'number' && data.pairingRequestedAt > 0
            ? data.pairingRequestedAt
            : Date.now();
        setSessionPairLoading((prev) => ({ ...prev, [sid]: false }));
        setSessionPairError((prev) => ({ ...prev, [sid]: '' }));
        if (cleanCode) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sid
                ? {
                    ...s,
                    pairingCode: cleanCode,
                    pairingPhone: data?.phoneNumber || s.pairingPhone,
                    pairingRequestedAt: reqTs,
                  }
                : s,
            ),
          );
          setSessionLinkTab((prev) => ({ ...prev, [sid]: 'phone' }));
          pushToast('success', `Kode tautan (${sid}): ${cleanCode}`, 'Kode Tautan Siap');
        }
      },
    );

    socket.on('session_pairing_error', (data: { sessionId?: string; message?: string }) => {
      const sid = String(data?.sessionId || '');
      const msg = data?.message || 'Gagal meminta kode tautan WhatsApp.';
      if (sid) {
        setSessionPairLoading((prev) => ({ ...prev, [sid]: false }));
        setSessionPairError((prev) => ({ ...prev, [sid]: msg }));
      }
      pushToast('error', msg, sid ? `Gagal Kode (${sid})` : 'Gagal Membuat Kode');
    });

    socket.on('session_failover', (data: Partial<FailoverNotice>) => {
      if (!data?.toSessionId) return;
      const noticeObj = {
        fromSessionId: String(data.fromSessionId || ''),
        fromLabel: String(data.fromLabel || 'Sesi Sebelumnya'),
        toSessionId: String(data.toSessionId),
        toLabel: String(data.toLabel || data.toSessionId),
        toPhone: data.toPhone ? String(data.toPhone) : null,
        reason: String(data.reason || 'Terputus mendadak'),
        timestamp: Date.now(),
      };
      setActiveSessionId(String(data.toSessionId));
      pushToast(
        'warning',
        `${noticeObj.fromLabel} terputus (${noticeObj.reason}). Beralih otomatis ke ${noticeObj.toLabel}${noticeObj.toPhone ? ` (+${noticeObj.toPhone})` : ''}.`,
        t.sessionFailoverTitle,
      );
    });

    socket.on('self_heal_notice', (data: { type?: FloatingToast['type']; title?: string; message?: string }) => {
      const kind = data?.type === 'success' || data?.type === 'error' || data?.type === 'info' ? data.type : 'warning';
      const msg = data?.message || 'Menjalankan perbaikan otomatis...';
      pushToast(kind, msg, data?.title || 'Perbaikan Otomatis');
    });

    socket.on(
      'npm_update_status',
      (data: {
        running?: boolean;
        task?: 'update' | 'setup' | 'install_legacy' | 'build' | 'git_update' | null;
        status?: 'idle' | 'running' | 'done' | 'error';
        message?: string;
        output?: string;
        missingPackages?: string[];
      }) => {
        const running = Boolean(data?.running);
        const task = data?.task ?? null;
        const status = data?.status || (running ? 'running' : 'idle');
        const message = typeof data?.message === 'string' ? data.message : '';
        const output = typeof data?.output === 'string' ? data.output : '';
        const missingPackages = Array.isArray(data?.missingPackages) ? data.missingPackages : [];
        setNpmUpdateState({ running, task, status, message, output, missingPackages });
        const toastTitle =
          task === 'setup'
            ? 'Setup & Start'
            : task === 'install_legacy'
              ? 'Install Modul'
              : task === 'build'
                ? 'npm run build'
                : task === 'git_update'
                  ? 'Update Versi'
                  : 'Update NPM';
        if (npmUpdatePrevRunningRef.current && !running) {
          if (status === 'done') {
            pushToast('success', message || t.npmUpdateSuccess, toastTitle);
          } else if (status === 'error') {
            pushToast('error', message || t.npmUpdateFailed, toastTitle);
          }
        }
        npmUpdatePrevRunningRef.current = running;
      },
    );

    socket.on('whatsapp_ready', (data: { message?: string }) => {
      setEngineAvailable(true);
      setIsWhatsAppReady(true);
      setQrCodeUrl(null);
      setPairingCode(null);
      setPairingRequestedAt(null);
      setPairingLoading(false);
      setPairingError('');
      setConnectionLabel('Terhubung');
      setConnectionTone('ready');
      const readyMsg = data?.message || 'Sesi WhatsApp aktif dan siap memeriksa nomor.';
      setStatusMessage(readyMsg);
      pushToast('success', readyMsg, 'WhatsApp Terhubung');
      if (activePageRef.current === 'inbox') {
        clearInboxAutoRetry();
        window.setTimeout(() => {
          if (socket.connected) {
            setInboxLoadingChats(true);
            socket.emit('inbox_get_chats');
            socket.emit('inbox_get_stories', { force: true });
          }
        }, 900);
      }
    });

    socket.on('whatsapp_disconnected', (data: { reason?: string }) => {
      setIsWhatsAppReady(false);
      setQrCodeUrl(null);
      setPairingCode(null);
      setPairingRequestedAt(null);
      setPairingLoading(false);
      setPairingError('');
      setIsScanActive(false);
      setIsScanningPaused(false);
      setIsScanFailoverWaiting(false);
      setActiveScanType(null);
      setIsSending(false);
      setConnectionLabel('Terputus');
      setConnectionTone('error');
      const reasonMsg = data?.reason || 'Koneksi WhatsApp terputus. Menunggu inisialisasi ulang.';
      setStatusMessage(reasonMsg);
      pushToast('warning', reasonMsg, 'Koneksi Terputus');
    });

    socket.on('auth_failure', (data: { message?: string }) => {
      setIsWhatsAppReady(false);
      setPairingCode(null);
      setPairingRequestedAt(null);
      setPairingLoading(false);
      setIsScanActive(false);
      setActiveScanType(null);
      const authMsg = `Autentikasi WhatsApp gagal: ${data?.message || 'Silakan pindai ulang QR Code.'}`;
      setGeneralNotice({
        type: 'error',
        text: authMsg,
      });
      pushToast('error', authMsg, 'Autentikasi Gagal');
    });

    socket.on('mass_scan_started', (data: { message?: string; total?: number }) => {
      const totalNum = Math.max(0, Number(data?.total ?? 0));
      setIsScanActive(true);
      setIsScanningPaused(false);
      setIsScanFailoverWaiting(false);
      setActiveScanType('mass');
      setScanPct(0);
      setMassScanProcessed(0);
      setMassScanTotal(totalNum);
      setScanProgressText(data?.message || 'Pemindaian massal dimulai...');
      setGeneralNotice({ type: 'info', text: data?.message || 'Pemindaian massal dimulai.' });
    });

    socket.on('instant_scan_started', (data: { message?: string; total?: number }) => {
      const totalNum = Math.max(0, Number(data?.total ?? 0));
      setIsScanActive(true);
      setIsScanningPaused(false);
      setIsScanFailoverWaiting(false);
      setActiveScanType('instant');
      setInstantScanPct(0);
      setInstantScanProcessed(0);
      setInstantScanTotal(totalNum);
      setInstantScanProgressText(data?.message || 'Pemeriksaan instan dimulai...');
      setInstantRows([]);
      setInstantFoundWithPhoto([]);
      setInstantFoundWithoutPhoto([]);
      setInstantNotFound([]);
      setInstantNotice({ type: 'info', text: data?.message || 'Pemeriksaan instan dimulai.' });
    });

    socket.on('scan_status', (data: { status?: string; message?: string; type?: ScanType }) => {
      const targetType = data?.type ?? activeScanTypeRef.current;
      if (data?.status === 'paused') {
        setIsScanActive(true);
        setIsScanningPaused(true);
        if (targetType === 'mass' || targetType === 'instant') setActiveScanType(targetType);
        if (targetType === 'mass') setScanProgressText(data.message || 'Pemindaian dijeda.');
        else {
          setInstantScanProgressText(data.message || 'Pemindaian dijeda.');
          setInstantNotice({ type: 'info', text: data.message || 'Pemindaian dijeda.' });
        }
      } else if (data?.status === 'failover_waiting') {
        const msg = data.message || 'Menunggu pemulihan / pengalihan sesi otomatis...';
        setIsScanActive(true);
        setIsScanningPaused(true);
        setIsScanFailoverWaiting(true);
        if (targetType === 'mass' || targetType === 'instant') setActiveScanType(targetType);
        if (targetType === 'mass') {
          setScanProgressText(msg);
          setGeneralNotice({ type: 'info', text: msg });
        } else {
          setInstantScanProgressText(msg);
          setInstantNotice({ type: 'info', text: msg });
        }
      } else if (data?.status === 'resumed') {
        setIsScanActive(true);
        setIsScanningPaused(false);
        setIsScanFailoverWaiting(false);
        if (targetType === 'mass' || targetType === 'instant') setActiveScanType(targetType);
        if (targetType === 'mass') {
          setScanProgressText(data.message || 'Pemindaian dilanjutkan.');
          setGeneralNotice({ type: 'info', text: data.message || 'Pemindaian dilanjutkan.' });
        } else {
          setInstantScanProgressText(data.message || 'Pemindaian dilanjutkan.');
          setInstantNotice({ type: 'info', text: data.message || 'Pemindaian dilanjutkan.' });
        }
      } else if (data?.status === 'cancelled') {
        setIsScanActive(false);
        setIsScanningPaused(false);
        setIsScanFailoverWaiting(false);
        setActiveScanType(null);
        const msg = 'Pemindaian dibatalkan. Hasil yang sudah terkumpul tetap dipertahankan.';
        if (targetType === 'mass') {
          setScanProgressText(msg);
          setGeneralNotice({ type: 'info', text: msg });
        } else {
          setInstantScanProgressText(msg);
          setInstantNotice({ type: 'info', text: msg });
        }
      } else if (data?.status === 'cache_cleared') {
        setGeneralNotice({ type: 'success', text: data.message || 'Cache berhasil dibersihkan.' });
      } else if (data?.status === 'error') {
        setGeneralNotice({ type: 'error', text: data.message || 'Terjadi kesalahan pada server.' });
      }
    });

    socket.on(
      'scan_progress',
      (data: {
        currentNumber?: string;
        formattedNumber?: string;
        isRegistered?: boolean;
        isError?: boolean;
        error?: string | null;
        profilePicUrl?: string | null;
        processed?: number;
        total?: number;
        percentage?: number;
        statusText?: string;
        debug_info?: string;
      }) => {
        setIsScanActive(true);
        setActiveScanType('mass');
        const num = String(data.currentNumber ?? '');
        const pct = Math.min(100, Math.max(0, Number(data.percentage ?? 0)));
        const safePic = getSafeExternalUrl(data.profilePicUrl);
        const rowIsError = Boolean(data.isError || data.error);
        if (typeof data.processed === 'number') setMassScanProcessed(data.processed);
        else setMassScanProcessed((p) => p + 1);
        if (typeof data.total === 'number' && data.total > 0) setMassScanTotal(data.total);
        setScanPct(pct);
        setScanProgressText(`${data.statusText || `Memeriksa ${num}`}`);
        setMassRows((prev) => [
          ...prev,
          {
            index: prev.length + 1,
            originalNumber: num,
            waLinkDigits: String(data.formattedNumber ?? '').replace(/[^0-9]/g, ''),
            isRegistered: !rowIsError && Boolean(data.isRegistered),
            isError: rowIsError,
            detail: rowIsError ? String(data.error || data.debug_info || 'Error pemeriksaan') : String(data.debug_info || 'OK'),
            profilePicUrl: safePic,
          },
        ]);
        if (rowIsError) {
          // Jangan masukkan nomor yang error ke daftar Tidak Ditemukan
          return;
        }
        if (data.isRegistered) {
          if (safePic) setMassFoundWithPhoto((prev) => [...prev, num]);
          else setMassFoundWithoutPhoto((prev) => [...prev, num]);
        } else {
          setMassNotFound((prev) => [...prev, num]);
        }
      },
    );

    socket.on(
      'single_whatsapp_number_result',
      (data: {
        originalNumber?: string;
        formattedNumberForLink?: string;
        isRegistered?: boolean;
        isError?: boolean;
        profilePicUrl?: string | null;
        processed?: number;
        total?: number;
        percentage?: number;
        debug_info?: string;
        error?: string | null;
      }) => {
        setIsScanActive(true);
        setActiveScanType('instant');
        const num = String(data.originalNumber ?? '');
        const safePic = getSafeExternalUrl(data.profilePicUrl);
        const rowIsError = Boolean(data.isError || data.error);
        if (typeof data.total === 'number' && data.total > 0) setInstantScanTotal(data.total);
        setInstantScanProcessed((prev) => {
          const nextProcessed = typeof data.processed === 'number' ? data.processed : prev + 1;
          const totalNum = typeof data.total === 'number' && data.total > 0 ? data.total : 0;
          const pct =
            typeof data.percentage === 'number'
              ? Math.min(100, Math.max(0, data.percentage))
              : totalNum > 0
                ? Math.min(100, (nextProcessed / totalNum) * 100)
                : 0;
          setInstantScanPct(pct);
          setInstantScanProgressText(
            totalNum > 0 ? `Memeriksa ${nextProcessed}/${totalNum}: ${num}` : `Memeriksa ${num}`,
          );
          return nextProcessed;
        });
        setInstantRows((prev) => [
          ...prev,
          {
            index: prev.length + 1,
            originalNumber: num,
            waLinkDigits: String(data.formattedNumberForLink ?? '').replace(/[^0-9]/g, ''),
            isRegistered: !rowIsError && Boolean(data.isRegistered),
            isError: rowIsError,
            detail: rowIsError ? String(data.error || data.debug_info || 'Error pemeriksaan') : String(data.debug_info || 'OK'),
            profilePicUrl: safePic,
          },
        ]);
        if (rowIsError) {
          // Jangan masukkan nomor yang error ke daftar Tidak Ditemukan
          return;
        }
        if (data.isRegistered) {
          if (safePic) setInstantFoundWithPhoto((prev) => [...prev, num]);
          else setInstantFoundWithoutPhoto((prev) => [...prev, num]);
        } else {
          setInstantNotFound((prev) => [...prev, num]);
        }
      },
    );

    socket.on('scan_complete', (data: { message?: string; type?: ScanType }) => {
      const targetType = data?.type ?? activeScanTypeRef.current;
      if (targetType === 'mass') {
        setScanPct(100);
        setScanProgressText('Pemindaian massal selesai.');
        setGeneralNotice({ type: 'success', text: data?.message || 'Pemindaian massal selesai.' });
      } else {
        setInstantScanPct(100);
        setInstantScanProgressText(data?.message || 'Pemeriksaan instan selesai.');
        setInstantNotice({ type: 'success', text: data?.message || 'Pemeriksaan instan selesai.' });
      }
      setIsScanActive(false);
      setIsScanningPaused(false);
      setIsScanFailoverWaiting(false);
      setActiveScanType(null);
    });

    socket.on('scan_error', (data: { message?: string; type?: ScanType }) => {
      const targetType = data?.type ?? activeScanTypeRef.current;
      const msg = data?.message || 'Terjadi kesalahan pemindaian.';
      if (targetType === 'instant') setInstantNotice({ type: 'error', text: msg });
      else setGeneralNotice({ type: 'error', text: msg });
      setIsScanActive(false);
      setIsScanningPaused(false);
      setIsScanFailoverWaiting(false);
      setActiveScanType(null);
    });

    socket.on(
      'whatsapp_profile_result',
      (data: {
        isRegistered?: boolean;
        profilePicUrl?: string | null;
        formattedNumber?: string;
        jid?: string | null;
        displayName?: string | null;
        pushname?: string | null;
        savedName?: string | null;
        shortName?: string | null;
        verifiedName?: string | null;
        verifiedLevel?: number | null;
        about?: string | null;
        aboutUpdatedAt?: number | null;
        isBusiness?: boolean;
        isEnterprise?: boolean;
        isMyContact?: boolean;
        isBlocked?: boolean;
        commonGroupsCount?: number | null;
        businessProfile?: {
          description?: string | null;
          category?: string | null;
          labels?: string[];
          businessHours?: ParsedBusinessHours | null;
          email?: string | null;
          websites?: string[];
          address?: string | null;
        } | null;
        error?: string | null;
      }) => {
        if (data?.error) {
          setProfileResult(null);
          setSearchNotice({ type: 'error', text: data.error });
          return;
        }
        setProfilePicBroken(false);
        setSearchNotice(null);
        const bp = data?.businessProfile;
        setProfileResult({
          isRegistered: Boolean(data?.isRegistered),
          profilePicUrl: getSafeExternalUrl(data?.profilePicUrl),
          formattedNumber: String(data?.formattedNumber ?? '').replace(/[^0-9]/g, ''),
          jid: typeof data?.jid === 'string' && data.jid.trim() ? data.jid.trim() : null,
          displayName: typeof data?.displayName === 'string' && data.displayName.trim() ? data.displayName.trim() : null,
          pushname: typeof data?.pushname === 'string' && data.pushname.trim() ? data.pushname.trim() : null,
          savedName: typeof data?.savedName === 'string' && data.savedName.trim() ? data.savedName.trim() : null,
          shortName: typeof data?.shortName === 'string' && data.shortName.trim() ? data.shortName.trim() : null,
          verifiedName: typeof data?.verifiedName === 'string' && data.verifiedName.trim() ? data.verifiedName.trim() : null,
          verifiedLevel: typeof data?.verifiedLevel === 'number' ? data.verifiedLevel : null,
          about: typeof data?.about === 'string' && data.about.trim() ? data.about.trim() : null,
          aboutUpdatedAt: typeof data?.aboutUpdatedAt === 'number' && data.aboutUpdatedAt > 0 ? data.aboutUpdatedAt : null,
          isBusiness: Boolean(data?.isBusiness),
          isEnterprise: Boolean(data?.isEnterprise),
          isMyContact: Boolean(data?.isMyContact),
          isBlocked: Boolean(data?.isBlocked),
          commonGroupsCount: typeof data?.commonGroupsCount === 'number' ? data.commonGroupsCount : null,
          businessProfile: bp
            ? {
                description: typeof bp.description === 'string' && bp.description.trim() ? bp.description.trim() : null,
                category: typeof bp.category === 'string' && bp.category.trim() ? bp.category.trim() : null,
                labels: Array.isArray(bp.labels)
                  ? bp.labels.filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
                  : [],
                businessHours:
                  bp.businessHours &&
                  typeof bp.businessHours === 'object' &&
                  Array.isArray(bp.businessHours.days)
                    ? {
                        timezone:
                          typeof bp.businessHours.timezone === 'string'
                            ? bp.businessHours.timezone
                            : null,
                        days: bp.businessHours.days,
                      }
                    : null,
                email: typeof bp.email === 'string' && bp.email.trim() ? bp.email.trim() : null,
                websites: Array.isArray(bp.websites)
                  ? bp.websites.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
                  : [],
                address: typeof bp.address === 'string' && bp.address.trim() ? bp.address.trim() : null,
              }
            : null,
        });
      },
    );

    socket.on('bulk_send_started', (data: { total?: number; numbers?: string[]; message?: string }) => {
      const nums = Array.isArray(data?.numbers) ? data.numbers : [];
      setIsSending(true);
      setSendTotal(typeof data?.total === 'number' ? data.total : nums.length);
      setSendDoneCount(0);
      setSendRows(
        nums.map((num, idx) => ({
          index: idx + 1,
          originalNumber: String(num),
          formattedNumber: cleanAndFormatNumber(String(num)),
          status: 'pending',
          detail: 'Menunggu giliran...',
        })),
      );
      setSendNotice({
        type: 'info',
        text: data?.message || `Memulai pengiriman berurutan ke ${nums.length} nomor...`,
      });
    });

    socket.on(
      'bulk_send_progress',
      (data: {
        index?: number;
        total?: number;
        originalNumber?: string;
        formattedNumber?: string;
        status?: SendStatus;
        detail?: string;
        delayRemainingSec?: number;
      }) => {
        const seqIndex = Number(data?.index ?? 0);
        const status: SendStatus =
          data?.status === 'sent' ||
          data?.status === 'failed' ||
          data?.status === 'sending' ||
          data?.status === 'waiting'
            ? data.status
            : 'pending';
        const formatted = String(data?.formattedNumber ?? '').replace(/[^0-9]/g, '');
        const delayRemainingSec =
          typeof data?.delayRemainingSec === 'number' && Number.isFinite(data.delayRemainingSec)
            ? data.delayRemainingSec
            : undefined;
        setSendRows((prev) => {
          const exists = prev.some((r) => r.index === seqIndex);
          const updated: BulkSendRow = {
            index: seqIndex,
            originalNumber: String(data?.originalNumber ?? ''),
            formattedNumber: formatted,
            status,
            detail: String(data?.detail || ''),
            delayRemainingSec,
          };
          if (exists) {
            return prev.map((r) => (r.index === seqIndex ? updated : r));
          }
          return [...prev, updated].sort((a, b) => a.index - b.index);
        });
        if (status === 'sent' || status === 'failed') {
          setSendDoneCount((prev) => Math.max(prev, seqIndex));
        }
      },
    );

    socket.on(
      'bulk_send_complete',
      (data: { total?: number; sentCount?: number; failedCount?: number; message?: string }) => {
        setIsSending(false);
        if (typeof data?.total === 'number') setSendDoneCount(data.total);
        setSendNotice({
          type: (data?.failedCount ?? 0) > 0 && (data?.sentCount ?? 0) === 0 ? 'error' : 'success',
          text:
            data?.message ||
            `Selesai: ${data?.sentCount ?? 0} terkirim, ${data?.failedCount ?? 0} gagal.`,
        });
      },
    );

    socket.on('bulk_send_cancelled', (data: { message?: string }) => {
      setIsSending(false);
      setSendNotice({
        type: 'info',
        text: data?.message || 'Pengiriman pesan dibatalkan.',
      });
    });

    socket.on('bulk_send_error', (data: { message?: string }) => {
      setIsSending(false);
      setSendNotice({
        type: 'error',
        text: data?.message || 'Terjadi kesalahan saat mengirim pesan.',
      });
    });

    // WhatsApp Inbox listeners
    socket.on(
      'inbox_loading_progress',
      (data: { percent?: number; message?: string; current?: number; total?: number }) => {
        const pct = Math.min(100, Math.max(0, Number(data?.percent ?? 0)));
        setInboxLoadProgress({
          percent: pct,
          message: String(data?.message || 'Memproses data WhatsApp...'),
          current: Number(data?.current ?? 0),
          total: Number(data?.total ?? 0),
        });
      },
    );

    socket.on(
      'inbox_chats',
      (data: { chats?: InboxChat[]; error?: string; autoRetry?: boolean; recovering?: boolean; syncing?: boolean }) => {
        if (data?.error) {
          if (data.syncing && activePageRef.current === 'inbox') {
            setInboxRecovering(false);
            setInboxLoadingChats(true);
            setInboxError('');
            setInboxLoadProgress({
              percent: 18,
              message: data.error,
              current: 0,
              total: 0,
            });
            if (inboxRetryTimerRef.current !== null) {
              window.clearTimeout(inboxRetryTimerRef.current);
            }
            inboxRetryTimerRef.current = window.setTimeout(() => {
              inboxRetryTimerRef.current = null;
              if (socket.connected && activePageRef.current === 'inbox') {
                socket.emit('inbox_get_chats');
              }
            }, 2200);
            return;
          }
          const shouldAutoRetry =
            Boolean(data.autoRetry || data.recovering) && activePageRef.current === 'inbox';
          if (shouldAutoRetry && inboxRetryCountRef.current < 8) {
            const nextAttempt = inboxRetryCountRef.current + 1;
            inboxRetryCountRef.current = nextAttempt;
            setInboxRetryCount(nextAttempt);
            setInboxRecovering(true);
            setInboxLoadingChats(true);
            setInboxLoadProgress({
              percent: Math.min(28, 10 + nextAttempt * 2),
              message: data.error || 'Memperbaiki & memuat ulang daftar chat...',
              current: 0,
              total: 0,
            });
            if (nextAttempt === 1) {
              setInboxError(data.error);
            }
            if (inboxRetryTimerRef.current !== null) {
              window.clearTimeout(inboxRetryTimerRef.current);
            }
            const delayMs = Math.min(5000, 1800 + nextAttempt * 700);
            inboxRetryTimerRef.current = window.setTimeout(() => {
              inboxRetryTimerRef.current = null;
              if (socket.connected && activePageRef.current === 'inbox') {
                setInboxLoadingChats(true);
                socket.emit('inbox_get_chats');
              }
            }, delayMs);
            return;
          }
          clearInboxAutoRetry();
          setInboxLoadingChats(false);
          setInboxLoadProgress({ percent: 0, message: data.error, current: 0, total: 0 });
          setInboxError(data.error);
          return;
        }
        clearInboxAutoRetry();
        setInboxLoadingChats(false);
        setInboxLoadProgress({ percent: 100, message: 'Selesai memuat.', current: 0, total: 0 });
        setInboxError('');
        const list = Array.isArray(data?.chats)
          ? data.chats.map((c) => ({
              ...c,
              profilePicUrl: getSafeExternalUrl(c.profilePicUrl),
            }))
          : [];
        setInboxChats(list);
        if (activeChatIdRef.current) {
          const updated = list.find((c) => c.id === activeChatIdRef.current);
          if (updated) setActiveChatInfo(updated);
        }
      },
    );

    socket.on(
      'inbox_messages',
      (data: {
        chatId?: string;
        chat?: InboxChat;
        messages?: InboxMessage[];
        presence?: PresenceInfo | null;
        limit?: number;
        hasMore?: boolean;
        error?: string;
      }) => {
        setInboxLoadingMessages(false);
        if (data?.error) {
          setInboxError(data.error);
          return;
        }
        setInboxError('');
        const targetId = String(data?.chatId || '');
        if (!targetId) return;
        setActiveChatId(targetId);
        setMobileShowChatPanel(true);
        if (data?.presence) {
          const p = data.presence;
          setChatPresenceMap((prev) => ({ ...prev, [targetId]: p }));
        }
        if (data?.chat) {
          const safeChat: InboxChat = {
            ...data.chat,
            profilePicUrl: getSafeExternalUrl(data.chat.profilePicUrl),
          };
          setActiveChatInfo(safeChat);
          setInboxChats((prev) => {
            const exists = prev.some((c) => c.id === safeChat.id);
            const updated = exists
              ? prev.map((c) => (c.id === safeChat.id ? { ...c, ...safeChat, unreadCount: 0 } : c))
              : [{ ...safeChat, unreadCount: 0 }, ...prev];
            return [...updated].sort((a, b) => b.timestamp - a.timestamp);
          });
        }
        const incoming = Array.isArray(data?.messages) ? data.messages : [];
        const dedupedMap = new Map<string, InboxMessage>();
        incoming.forEach((m) => dedupedMap.set(m.id, m));
        const sorted = Array.from(dedupedMap.values()).sort((a, b) => a.timestamp - b.timestamp);
        setInboxMessages(sorted);
        setInboxHasMore(Boolean(data?.hasMore));
        if (typeof data?.limit === 'number') setInboxLimit(data.limit);
      },
    );

    socket.on('inbox_presence_update', (data: { chatId?: string; presence?: PresenceInfo }) => {
      const chatId = String(data?.chatId || '');
      if (!chatId || !data?.presence) return;
      const p = data.presence;
      setChatPresenceMap((prev) => ({ ...prev, [chatId]: p }));
    });

    socket.on(
      'inbox_media',
      (data: {
        sessionId?: string;
        chatId?: string;
        messageId?: string;
        mimetype?: string;
        dataUrl?: string;
        filename?: string | null;
        error?: string;
      }) => {
        if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
        const messageId = String(data?.messageId || '');
        if (!messageId) return;
        if (data?.error) {
          setInboxMediaMap((prev) => ({
            ...prev,
            [messageId]: { loading: false, error: data.error },
          }));
          return;
        }
        const safeDataUrl = getSafeMediaDataUrl(data?.dataUrl);
        if (!safeDataUrl) {
          setInboxMediaMap((prev) => ({
            ...prev,
            [messageId]: { loading: false, error: 'Format media tidak aman atau tidak valid.' },
          }));
          return;
        }
        setInboxMediaMap((prev) => ({
          ...prev,
          [messageId]: {
            loading: false,
            dataUrl: safeDataUrl,
            mimetype: data?.mimetype || '',
            filename: data?.filename || null,
          },
        }));
      },
    );

    socket.on('inbox_message_sent', (data: { chatId?: string; message?: InboxMessage }) => {
      setInboxSendingReply(false);
      setInboxReplyTarget(null);
      setInboxReplyText('');
      setStagedAttachment(null);
      const msg = data?.message;
      if (!msg) return;
      if (activeChatIdRef.current === data.chatId) {
        setInboxMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg].sort((a, b) => a.timestamp - b.timestamp);
        });
      }
      setInboxChats((prev) => {
        const existing = prev.find((c) => c.id === data.chatId);
        if (!existing) return prev;
        const preview =
          msg.body ||
          msg.linkPreview?.url ||
          (msg.type === 'image'
            ? '[Foto]'
            : msg.type === 'video'
              ? '[Video]'
              : msg.type === 'ptt' || msg.type === 'audio'
                ? '[Pesan Suara]'
                : msg.type === 'document'
                  ? `[Dokumen] ${msg.filename || ''}`.trim()
                  : existing.lastMessagePreview);
        const updated: InboxChat = {
          ...existing,
          timestamp: Math.max(existing.timestamp, msg.timestamp),
          lastMessageId: msg.id,
          lastMessagePreview: preview,
          lastMessageFromMe: true,
          lastMessageAck: msg.ack ?? 1,
        };
        return [updated, ...prev.filter((c) => c.id !== data.chatId)].sort(
          (a, b) => b.timestamp - a.timestamp,
        );
      });
    });

    socket.on('inbox_send_error', (data: { chatId?: string; message?: string }) => {
      setInboxSendingReply(false);
      setInboxError(data?.message || 'Gagal mengirim pesan.');
    });

    socket.on(
      'inbox_message_ack',
      (data: {
        chatId?: string;
        messageId?: string;
        ack?: number;
        sentAt?: number | null;
        deliveredAt?: number | null;
        readAt?: number | null;
      }) => {
        const chatId = String(data?.chatId || '');
        const messageId = String(data?.messageId || '');
        const ack = Number(data?.ack);
        if (!chatId || !messageId || !Number.isFinite(ack)) return;
        const patchAckMeta = (prevMeta?: MessageAckMeta | null): MessageAckMeta => ({
          ack: Math.max(prevMeta?.ack ?? 0, ack),
          sentAt: data?.sentAt ?? prevMeta?.sentAt ?? null,
          deliveredAt: data?.deliveredAt ?? prevMeta?.deliveredAt ?? null,
          readAt: data?.readAt ?? prevMeta?.readAt ?? null,
        });
        if (activeChatIdRef.current === chatId) {
          setInboxMessages((prev) =>
            prev.map((m) =>
              m.id === messageId
                ? { ...m, ack: Math.max(m.ack ?? 0, ack), ackMeta: patchAckMeta(m.ackMeta) }
                : m,
            ),
          );
        }
        setMessageInfoModal((prev) =>
          prev && prev.message.id === messageId
            ? {
                ...prev,
                message: { ...prev.message, ack: Math.max(prev.message.ack ?? 0, ack) },
                ackMeta: patchAckMeta(prev.ackMeta),
              }
            : prev,
        );
        setInboxChats((prev) =>
          prev.map((c) => {
            if (c.id !== chatId || !c.lastMessageFromMe) return c;
            if (c.lastMessageId && c.lastMessageId !== messageId) return c;
            return { ...c, lastMessageAck: ack };
          }),
        );
      },
    );

    socket.on(
      'inbox_message_info',
      (data: {
        chatId?: string;
        messageId?: string;
        ackMeta?: MessageAckMeta | null;
        delivery?: MessageReceiptEntry[];
        read?: MessageReceiptEntry[];
        played?: MessageReceiptEntry[];
        deliveryRemaining?: number;
        readRemaining?: number;
        error?: string;
      }) => {
        const messageId = String(data?.messageId || '');
        if (!messageId) return;
        if (data?.ackMeta) {
          const meta = data.ackMeta;
          setInboxMessages((prev) =>
            prev.map((m) =>
              m.id === messageId
                ? { ...m, ack: Math.max(m.ack ?? 0, meta.ack), ackMeta: meta }
                : m,
            ),
          );
        }
        setMessageInfoModal((prev) => {
          if (!prev || prev.message.id !== messageId) return prev;
          return {
            ...prev,
            loading: false,
            ackMeta: data?.ackMeta || prev.ackMeta,
            delivery: Array.isArray(data?.delivery) ? data.delivery : prev.delivery,
            read: Array.isArray(data?.read) ? data.read : prev.read,
            played: Array.isArray(data?.played) ? data.played : prev.played,
            deliveryRemaining: Number(data?.deliveryRemaining ?? prev.deliveryRemaining ?? 0),
            readRemaining: Number(data?.readRemaining ?? prev.readRemaining ?? 0),
            error: data?.error,
          };
        });
      },
    );

    socket.on('inbox_calls', (data: { calls?: InboxCallLogEntry[]; error?: string }) => {
      setInboxLoadingCalls(false);
      if (data?.error && !Array.isArray(data?.calls)) {
        setInboxError(data.error);
        return;
      }
      const list = Array.isArray(data?.calls)
        ? data.calls.map((c) => ({
            ...c,
            profilePicUrl: getSafeExternalUrl(c.profilePicUrl),
          }))
        : [];
      setInboxCalls(list);
    });

    socket.on('inbox_contacts', (data: { contacts?: InboxContact[]; error?: string }) => {
      setInboxLoadingContacts(false);
      if (data?.error) {
        setInboxContactsError(data.error);
        return;
      }
      setInboxContactsError('');
      const rawList = Array.isArray(data?.contacts)
        ? data.contacts.map((c) => ({
            ...c,
            profilePicUrl: getSafeExternalUrl(c.profilePicUrl),
          }))
        : [];
      // Filter duplikat bayangan @lid (mis. nama sama persis: 1 nomor asli <=13 digit & 1 ID LID 14-15 digit)
      const byDigits = new Map<string, InboxContact>();
      for (const c of rawList) {
        const d = String(c.phoneDigits || '').replace(/[^0-9]/g, '');
        if (!d || d.length < 7 || d.length > 15) continue;
        const jid = String(c.jid || c.id || '');
        const jidUser = jid.split('@')[0].replace(/[^0-9]/g, '');
        if (jid.endsWith('@lid') && d === jidUser) continue;
        const prev = byDigits.get(d);
        if (!prev) {
          byDigits.set(d, { ...c, phoneDigits: d });
        } else if ((!prev.name || /^[+0-9\s\-()]+$/.test(prev.name)) && c.name) {
          byDigits.set(d, { ...prev, name: c.name, profilePicUrl: prev.profilePicUrl || c.profilePicUrl });
        }
      }
      const byName = new Map<string, InboxContact[]>();
      for (const c of byDigits.values()) {
        const norm = (c.name || '').trim().toLowerCase();
        if (!norm || /^[+0-9\s\-()]+$/.test(norm)) continue;
        const arr = byName.get(norm) || [];
        arr.push(c);
        byName.set(norm, arr);
      }
      for (const group of byName.values()) {
        if (group.length < 2) continue;
        if (!group.some((x) => x.phoneDigits.length >= 8 && x.phoneDigits.length <= 13)) continue;
        for (const x of group) {
          if (x.phoneDigits.length >= 14) byDigits.delete(x.phoneDigits);
        }
      }
      setInboxContacts(Array.from(byDigits.values()));
    });

    socket.on('inbox_contacts_pics', (data: { updates?: Array<{ phoneDigits?: string; profilePicUrl?: string }> }) => {
      const updates = Array.isArray(data?.updates) ? data.updates : [];
      if (updates.length === 0) return;
      const picMap = new Map<string, string>();
      for (const u of updates) {
        const d = String(u?.phoneDigits || '').replace(/[^0-9]/g, '');
        const safe = getSafeExternalUrl(u?.profilePicUrl);
        if (d && safe) picMap.set(d, safe);
      }
      if (picMap.size === 0) return;
      setInboxContacts((prev) =>
        prev.map((c) => {
          const hit = picMap.get(c.phoneDigits);
          return hit ? { ...c, profilePicUrl: hit } : c;
        }),
      );
    });

    socket.on(
      'inbox_save_contact_result',
      (data: { ok?: boolean; syncedToPhone?: boolean; contact?: InboxContact; error?: string }) => {
        setSavingContact(false);
        if (!data?.ok || !data?.contact) {
          const msg = data?.error || 'Gagal menyimpan kontak.';
          setSaveContactMsg({ ok: false, text: msg });
          pushToast('error', msg, 'Kontak');
          saveAndChatAfterRef.current = false;
          return;
        }
        const saved = data.contact;
        setInboxContacts((prev) => {
          const filtered = prev.filter((c) => c.phoneDigits !== saved.phoneDigits);
          return [saved, ...filtered].sort((a, b) =>
            (a.name || a.phoneDigits).localeCompare(b.name || b.phoneDigits, 'id', { sensitivity: 'base' }),
          );
        });
        const okText = data.syncedToPhone
          ? `Kontak "${saved.name}" tersimpan & tersinkron ke WhatsApp!`
          : `Kontak "${saved.name}" tersimpan di daftar kontak lokal.`;
        setSaveContactMsg({ ok: true, text: okText });
        pushToast('success', okText, 'Kontak Disimpan');
        setNewContactName('');
        setNewContactPhone('');
        if (saveAndChatAfterRef.current) {
          saveAndChatAfterRef.current = false;
          setShowInboxFabPopover(false);
          setInboxError('');
          setInboxLoadingMessages(true);
          setMobileShowChatPanel(true);
          skipAutoScrollRef.current = false;
          socket.emit('inbox_open_chat_by_phone', { phoneNumber: saved.phoneDigits });
        }
      },
    );

    socket.on(
      'inbox_create_group_result',
      (data: { ok?: boolean; groupId?: string; title?: string; participantCount?: number; error?: string }) => {
        setCreatingGroup(false);
        if (!data?.ok) {
          const msg = data?.error || 'Gagal membuat grup baru.';
          setCreateGroupMsg({ ok: false, text: msg });
          pushToast('error', msg, 'Buat Grup');
          return;
        }
        const okText = `Grup "${data.title || 'Baru'}" berhasil dibuat (${data.participantCount || 1} peserta)!`;
        setCreateGroupMsg({ ok: true, text: okText });
        pushToast('success', okText, 'Grup Baru');
        setNewGroupTitle('');
        setNewGroupSelectedPhones([]);
        setNewGroupManualPhone('');
        socket.emit('inbox_get_chats');
        if (data.groupId) {
          setShowInboxFabPopover(false);
          setActiveChatId(data.groupId);
          setMobileShowChatPanel(true);
          setInboxLoadingMessages(true);
          socket.emit('inbox_get_messages', { chatId: data.groupId, limit: 40 });
        }
      },
    );

    socket.on('inbox_stories', (data: { sessionId?: string; stories?: InboxStoryGroup[]; error?: string; stale?: boolean; cached?: boolean }) => {
      if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
      setInboxLoadingStories(false);
      if (data?.error) {
        setInboxStoriesError(data.error);
        return;
      }
      setInboxStoriesError('');
      const list = Array.isArray(data?.stories)
        ? data.stories.map((g) => ({
            ...g,
            profilePicUrl: getSafeExternalUrl(g.profilePicUrl),
          }))
        : [];
      setInboxStories((prev) => {
        if (data?.stale && prev.length > 0) return prev;
        if (list.length === 0 && prev.length > 0 && data?.stale) return prev;
        return list;
      });
    });

    socket.on(
      'inbox_stories_meta',
      (data: { sessionId?: string; updates?: Array<{ authorId?: string; name?: string; phoneDigits?: string; profilePicUrl?: string | null }> }) => {
        if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
        const updates = Array.isArray(data?.updates) ? data.updates : [];
        if (updates.length === 0) return;
        const map = new Map<string, { name?: string; phoneDigits?: string; profilePicUrl?: string | null }>();
        for (const u of updates) {
          if (u?.authorId) map.set(u.authorId, u);
        }
        if (map.size === 0) return;
        const isRealTextName = (v?: string) => {
          const s = (v || '').trim();
          return Boolean(s && s !== 'Kontak' && !/^[+0-9\s\-()]+$/.test(s));
        };
        setInboxStories((prev) =>
          prev.map((g) => {
            const u = map.get(g.authorId);
            if (!u) return g;
            const nextName = isRealTextName(u.name)
              ? u.name!.trim()
              : isRealTextName(g.name)
                ? g.name
                : u.name || g.name;
            return {
              ...g,
              name: nextName,
              phoneDigits: u.phoneDigits || g.phoneDigits,
              profilePicUrl: u.profilePicUrl !== undefined ? getSafeExternalUrl(u.profilePicUrl) : g.profilePicUrl,
            };
          }),
        );
      },
    );

    socket.on('inbox_story_media', (data: { sessionId?: string; storyId?: string; dataUrl?: string; mimetype?: string; error?: string }) => {
      if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
      const sid = String(data?.storyId || '');
      if (!sid) return;
      const safeDataUrl = getSafeMediaDataUrl(data?.dataUrl);
      const isAllowedStoryMedia = Boolean(safeDataUrl && /^data:(image|video)\//i.test(safeDataUrl));
      if (data?.error || !safeDataUrl || !isAllowedStoryMedia) {
        setStoryMediaCache((prev) => ({
          ...prev,
          [sid]: { loading: false, error: data?.error || 'Media status tidak tersedia.' },
        }));
        return;
      }
      setStoryMediaCache((prev) => ({
        ...prev,
        [sid]: { loading: false, dataUrl: safeDataUrl, mimetype: data.mimetype },
      }));
    });

    socket.on(
      'wizard_groups',
      (data: { sessionId?: string; groups?: Array<{ id: string; name: string; participantCount: number }>; error?: string }) => {
        if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
        setWizardGroupsLoading(false);
        if (data?.error) {
          setWizardGroupsError(data.error);
          return;
        }
        setWizardGroupsError('');
        setWizardGroups(Array.isArray(data?.groups) ? data.groups : []);
      },
    );

    socket.on(
      'wizard_group_progress',
      (data: { sessionId?: string; current?: number; total?: number; entry?: { number: string; status: 'success' | 'exists' | 'error'; message: string } }) => {
        if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
        if (typeof data?.current === 'number' && typeof data?.total === 'number') {
          setWizardGroupProgress({ current: data.current, total: data.total });
        }
        if (data?.entry) {
          setWizardGroupResult((prev) => ({
            ok: prev?.ok ?? true,
            mode: prev?.mode ?? 'add',
            groupName: prev?.groupName,
            results: [...(prev?.results || []), data.entry!],
          }));
        }
      },
    );

    socket.on(
      'wizard_group_result',
      (data: {
        sessionId?: string;
        ok?: boolean;
        mode?: 'add' | 'create';
        groupName?: string;
        error?: string;
        results?: Array<{ number: string; status: 'success' | 'exists' | 'error'; message: string }>;
      }) => {
        if (data?.sessionId && data.sessionId !== activeSessionIdRef.current) return;
        setWizardGroupBusy(false);
        setWizardGroupProgress(null);
        setWizardGroupResult({
          ok: Boolean(data?.ok),
          mode: data?.mode === 'create' ? 'create' : 'add',
          groupName: data?.groupName,
          error: data?.error,
          results: Array.isArray(data?.results) ? data.results : [],
        });
        if (data?.ok) {
          pushToast(
            'success',
            data.mode === 'create'
              ? `Grup "${data.groupName || ''}" berhasil dibuat.`
              : `Berhasil memproses penambahan anggota ke "${data.groupName || 'grup'}".`,
            'Chat Wizard',
          );
          if (data.mode === 'create') socketRef.current?.emit('wizard_get_groups');
        } else if (data?.error) {
          pushToast('error', data.error, 'Chat Wizard');
        }
      },
    );

    socket.on('inbox_call_log', (data: { call?: InboxCallLogEntry }) => {
      const call = data?.call;
      if (!call || !call.chatId) return;
      const safeCall: InboxCallLogEntry = {
        ...call,
        profilePicUrl: getSafeExternalUrl(call.profilePicUrl),
      };
      setInboxCalls((prev) => {
        const filtered = prev.filter(
          (item) =>
            item.id !== safeCall.id &&
            !(
              item.chatId === safeCall.chatId &&
              Math.abs(item.timestamp - safeCall.timestamp) <= 4 &&
              item.isVideo === safeCall.isVideo
            ),
        );
        return [safeCall, ...filtered].sort((a, b) => b.timestamp - a.timestamp).slice(0, 150);
      });
    });

    socket.on('inbox_incoming_message', (data: { chat?: InboxChat; message?: InboxMessage }) => {
      const chat = data?.chat;
      const msg = data?.message;
      if (!chat || !msg) return;
      const safeChat: InboxChat = {
        ...chat,
        profilePicUrl: getSafeExternalUrl(chat.profilePicUrl),
      };
      const isViewingThisChat =
        activePageRef.current === 'inbox' && activeChatIdRef.current === safeChat.id;

      setInboxChats((prev) => {
        const existing = prev.find((c) => c.id === safeChat.id);
        const nextUnread = isViewingThisChat
          ? 0
          : msg.fromMe
            ? existing?.unreadCount ?? 0
            : (existing?.unreadCount ?? 0) + 1;
        const merged: InboxChat = {
          ...(existing ?? safeChat),
          ...safeChat,
          unreadCount: nextUnread,
          timestamp: Math.max(existing?.timestamp ?? 0, safeChat.timestamp, msg.timestamp),
          lastMessagePreview:
            safeChat.lastMessagePreview ||
            msg.body ||
            msg.linkPreview?.url ||
            (msg.hasMedia ? '[Media]' : ''),
          lastMessageFromMe: msg.fromMe,
          lastMessageAck: msg.fromMe ? (msg.ack ?? safeChat.lastMessageAck ?? 1) : null,
        };
        const rest = prev.filter((c) => c.id !== safeChat.id);
        return [merged, ...rest].sort((a, b) => b.timestamp - a.timestamp);
      });

      if (activeChatIdRef.current === safeChat.id) {
        setActiveChatInfo((prev) => (prev ? { ...prev, ...safeChat, unreadCount: 0 } : safeChat));
        setInboxMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg].sort((a, b) => a.timestamp - b.timestamp);
        });
      }
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
  }, [backendUrl]);

  // Lazy-fetch link metadata (/api/link-preview) for messages with HTTP/HTTPS links missing rich preview fields
  useEffect(() => {
    if (activePage !== 'inbox' || inboxMessages.length === 0) return;
    const baseApi = (backendUrl || '').replace(/\/+$/, '');
    const candidates = inboxMessages
      .map((m) => m.linkPreview?.url || extractFirstUrlFromText(m.body))
      .filter((u): u is string => Boolean(u));
    const uniqueUrls = Array.from(new Set(candidates)).slice(-12);
    for (const url of uniqueUrls) {
      if (linkPreviewCache[url] || linkPreviewInFlightRef.current.has(url)) continue;
      linkPreviewInFlightRef.current.add(url);
      setLinkPreviewCache((prev) => ({
        ...prev,
        [url]: {
          url,
          domain: (() => {
            try {
              return new URL(url).hostname.replace(/^www\./i, '');
            } catch {
              return '';
            }
          })(),
          title: null,
          description: null,
          loading: true,
        },
      }));
      fetch(`${baseApi}/api/link-preview?url=${encodeURIComponent(url)}`)
        .then((r) => r.json())
        .then((data) => {
          setLinkPreviewCache((prev) => ({
            ...prev,
            [url]: {
              url: data?.url || url,
              domain: data?.domain || prev[url]?.domain || '',
              title: data?.title || null,
              description: data?.description || null,
              imageUrl: getSafeExternalUrl(data?.imageUrl),
              siteName: data?.siteName || null,
              loading: false,
            },
          }));
        })
        .catch(() => {
          setLinkPreviewCache((prev) => ({
            ...prev,
            [url]: {
              ...prev[url],
              loading: false,
            },
          }));
        })
        .finally(() => {
          linkPreviewInFlightRef.current.delete(url);
        });
    }
  }, [activePage, inboxMessages, backendUrl, linkPreviewCache]);

  // Load fixed files metadata & initial system hardware metrics when opening fixes page
  useEffect(() => {
    if (activePage !== 'fixes') return;
    const baseApi = (backendUrl || '').replace(/\/+$/, '');
    fetch('/api/fixed-files')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.files)) setFixedFiles(data.files);
      })
      .catch(() => setFixedFiles([]));

    const pullMetrics = () => {
      fetch(`${baseApi}/api/system/metrics`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data && typeof data === 'object') setSystemMetrics(data as SystemMetricsPayload);
        })
        .catch(() => {});
    };
    pullMetrics();
    const timer = window.setInterval(pullMetrics, 3000);
    return () => window.clearInterval(timer);
  }, [activePage, backendUrl]);

  useEffect(() => {
    if (activePage !== 'fixes') return;
    setLoadingCode(true);
    fetch(`/api/fixed-files/${encodeURIComponent(selectedFileCode)}`)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('Gagal memuat file'))))
      .then((text) => setCodeContent(text))
      .catch(() => setCodeContent('// Gagal memuat isi file perbaikan dari server.'))
      .finally(() => setLoadingCode(false));
  }, [activePage, selectedFileCode]);

  const highlightedProvinceId = hlrCode.length === 2 ? (HLR_PROVINCE_MAP[hlrCode] ?? 'lainnya') : '';
  const highlightedProvinceName = useMemo(
    () => PROVINCES.find((p) => p.id === highlightedProvinceId)?.name ?? null,
    [highlightedProvinceId],
  );
  const filteredProvinces = useMemo(() => {
    const q = provinceQuery.trim().toLowerCase();
    return q ? PROVINCES.filter((p) => p.name.toLowerCase().includes(q)) : PROVINCES;
  }, [provinceQuery]);

  const matchedCountry = useMemo(
    () => COUNTRY_CODES.find((c) => c.code === countryCode) ?? null,
    [countryCode],
  );
  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    return q ? COUNTRY_CODES.filter((c) => c.name.toLowerCase().includes(q) || c.code.includes(q)) : COUNTRY_CODES;
  }, [countryQuery]);

  const visibleFixes = fixFilter === 'semua' ? BUG_FIXES : BUG_FIXES.filter((b) => b.file === fixFilter);
  const canStartScan = isSocketConnected && isWhatsAppReady && !isScanActive;

  const copyText = useCallback(async (key: string, text: string, onFail?: (msg: string) => void) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      onFail?.('Gagal menyalin otomatis ke clipboard.');
    }
  }, []);

  const sendToInstantChecker = (numbersText: string) => {
    setInstantInput(numbersText);
    setInstantNotice({
      type: 'info',
      text: `${numbersText.split('\n').filter(Boolean).length.toLocaleString('id-ID')} nomor dikirim ke Pemeriksa Instan.`,
    });
    instantSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSaveServerUrl = () => {
    const cleaned = serverDraft.trim().replace(/\/+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
      setBackendUrl(parsed.origin);
      window.localStorage.setItem('wa_tool_backend_url', parsed.origin);
      setServerError('');
      setServerModalOpen(false);
    } catch {
      setServerError('Masukkan URL server yang valid (contoh: http://localhost:3000).');
    }
  };

  const handleResetServerUrl = () => {
    const origin = window.location.origin;
    setServerDraft(origin);
    setBackendUrl(origin);
    window.localStorage.removeItem('wa_tool_backend_url');
    setServerError('');
    setServerModalOpen(false);
  };

  const handleGenerateLocal = () => {
    setLocalNotice(null);
    if (localPrefix.length < 4 || localPrefix.length > 6) {
      setLocalNotice({ type: 'error', text: 'Awalan harus 4–6 karakter (tanda + hanya di depan).' });
      return;
    }
    if (hlrCode.length !== 2) {
      setLocalNotice({ type: 'error', text: 'Kode operator / HLR harus tepat 2 digit angka.' });
      return;
    }
    const res = generateNumberRange(`${localPrefix}${hlrCode}`, localStart, localEnd);
    if (res.error) {
      setLocalNotice({ type: 'error', text: res.error });
      return;
    }
    setLocalOutput(res.numbers.join('\n'));
    setLocalCount(res.numbers.length);
    setLocalNotice({ type: 'success', text: `Berhasil menghasilkan ${res.numbers.length.toLocaleString('id-ID')} nomor lokal.` });
  };

  const handleGenerateInt = () => {
    setIntNotice(null);
    if (!countryCode || !/^[0-9]+$/.test(countryCode)) {
      setIntNotice({ type: 'error', text: 'Kode negara harus berupa angka tanpa tanda +.' });
      return;
    }
    const res = generateNumberRange(`+${countryCode}`, intStart, intEnd);
    if (res.error) {
      setIntNotice({ type: 'error', text: res.error });
      return;
    }
    setIntOutput(res.numbers.join('\n'));
    setIntCount(res.numbers.length);
    setIntNotice({ type: 'success', text: `Berhasil menghasilkan ${res.numbers.length.toLocaleString('id-ID')} nomor internasional.` });
  };

  const handleFormatPreview = async () => {
    const lines = instantInput.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) {
      setInstantNotice({ type: 'info', text: 'Masukkan minimal satu nomor untuk diformat.' });
      setFormattedPreview([]);
      return;
    }
    try {
      const response = await fetch(`${backendUrl}/api/format-numbers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ numbers: lines }),
      });
      if (!response.ok) throw new Error('fallback');
      const data = await response.json();
      if (Array.isArray(data.items)) {
        setFormattedPreview(data.items);
        setInstantNotice({
          type: 'success',
          text: `Format selesai: ${data.validCount} valid · ${data.invalidCount} tidak valid.`,
        });
        return;
      }
    } catch {
      // Fallback ke utilitas lokal
    }
    const localItems: FormattedPreviewRow[] = lines.map((original) => {
      const formatted = cleanAndFormatNumber(original);
      const valid = /^[0-9]{5,18}$/.test(formatted);
      return { original, formatted, waLink: valid ? `https://wa.me/${formatted}` : null, valid };
    });
    const validCount = localItems.filter((i) => i.valid).length;
    setFormattedPreview(localItems);
    setInstantNotice({
      type: 'success',
      text: `Format selesai: ${validCount} valid · ${localItems.length - validCount} tidak valid.`,
    });
  };

  const handleStartInstantScan = () => {
    const numbers = instantInput.split('\n').map((l) => l.trim()).filter(Boolean);
    if (numbers.length === 0) {
      setInstantNotice({ type: 'info', text: 'Masukkan minimal satu nomor telepon.' });
      return;
    }
    setInstantNotice(null);
    socketRef.current?.emit('start_instant_scan', { numbers });
  };

  const handleMassSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setGeneralNotice(null);
    if (!selectedFile) {
      setGeneralNotice({ type: 'info', text: 'Pilih file .txt terlebih dahulu.' });
      return;
    }
    const isTxt = selectedFile.type === 'text/plain' || selectedFile.name.toLowerCase().endsWith('.txt');
    if (!isTxt) {
      setGeneralNotice({ type: 'error', text: 'Tipe file harus .txt.' });
      return;
    }
    const text = await selectedFile.text();
    const numbers = text.split('\n').map((l) => l.trim()).filter(Boolean);
    if (numbers.length === 0) {
      setGeneralNotice({ type: 'info', text: 'File kosong atau tidak berisi nomor telepon.' });
      return;
    }
    const socket = socketRef.current;
    if (!socket?.id) {
      setGeneralNotice({ type: 'error', text: 'Koneksi Socket.IO belum siap.' });
      return;
    }

    setMassRows([]);
    setMassFoundWithPhoto([]);
    setMassFoundWithoutPhoto([]);
    setMassNotFound([]);
    setUploadPct(0);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${backendUrl}/check-whatsapp-numbers`, true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) setUploadPct((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      setUploadPct(null);
      if (xhr.status !== 200) {
        let msg = `Kesalahan server (HTTP ${xhr.status}).`;
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.error) msg = parsed.error;
        } catch {
          // Gunakan pesan default
        }
        setGeneralNotice({ type: 'error', text: msg });
      }
    };
    xhr.onerror = () => {
      setUploadPct(null);
      setGeneralNotice({ type: 'error', text: 'Kesalahan jaringan saat mengunggah file ke server.' });
    };
    xhr.send(JSON.stringify({ numbers, socketId: socket.id }));
  };

  const handleProfileSearch = () => {
    setSearchError('');
    setSearchNotice(null);
    setProfileResult(null);
    const cleaned = searchPhone.trim();
    if (!/^\+[0-9]{5,18}$/.test(cleaned)) {
      setSearchError('Masukkan nomor valid diawali kode negara, contoh: +6281234567890.');
      return;
    }
    setSearchNotice({ type: 'info', text: 'Mencari info profil WhatsApp...' });
    socketRef.current?.emit('search_whatsapp_profile', { phoneNumber: cleaned });
  };

  const parsedSendNumbers = useMemo(
    () =>
      sendNumbersInput
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    [sendNumbersInput],
  );
  const sendCount = parsedSendNumbers.length;
  const isSendCountExceeded = sendCount > 10;
  const sendProgressPct = sendTotal > 0 ? Math.min(100, Math.round((sendDoneCount / sendTotal) * 100)) : 0;

  const handleStartBulkSend = () => {
    setSendNotice(null);
    if (sendCount === 0) {
      setSendNotice({ type: 'error', text: 'Masukkan minimal 1 nomor tujuan (satu per baris).' });
      return;
    }
    if (sendCount > 10) {
      setSendNotice({
        type: 'error',
        text: `Maksimal 10 nomor per sekali kirim. Saat ini ada ${sendCount} nomor.`,
      });
      return;
    }
    const trimmedMessage = sendMessageText.trim();
    if (!trimmedMessage) {
      setSendNotice({ type: 'error', text: 'Isi pesan tidak boleh kosong.' });
      return;
    }
    if (!isSocketConnected) {
      setSendNotice({ type: 'error', text: 'Belum terhubung ke server Socket.IO.' });
      return;
    }
    const clampedDelay = Math.max(0, Math.min(300, Math.round(Number(sendDelaySeconds) || 0)));
    socketRef.current?.emit('start_bulk_send', {
      numbers: parsedSendNumbers,
      message: trimmedMessage,
      delaySeconds: clampedDelay,
    });
  };

  const handleCancelBulkSend = () => {
    socketRef.current?.emit('cancel_bulk_send');
  };

  const handleSwitchSession = (sessionId: string, autoStart = true) => {
    if (!sessionId || !socketRef.current || !isSocketConnected) return;
    activeSessionIdRef.current = sessionId;
    setActiveSessionId(sessionId);
    setInboxChats([]);
    setInboxMessages([]);
    setActiveChatId(null);
    setActiveChatInfo(null);
    setInboxCalls([]);
    setInboxStories([]);
    setInboxStoriesError('');
    setStoryMediaCache({});
    setActiveStoryGroupIdx(null);
    setInboxContacts([]);
    setInboxMediaMap({});
    setWizardGroups([]);
    setWizardSelectedGroupId('');
    setWizardGroupResult(null);
    socketRef.current.emit('switch_session', { sessionId, autoStart });
  };

  const handleStartSession = (sessionId: string, forceRestart = false) => {
    if (!sessionId || !socketRef.current || !isSocketConnected) return;
    socketRef.current.emit('start_session', { sessionId, forceRestart, priority: true });
  };

  const handleSaveSessionLabel = (sessionId: string) => {
    const trimmed = sessionLabelDraft.trim();
    if (trimmed && socketRef.current && isSocketConnected) {
      socketRef.current.emit('rename_session', { sessionId, label: trimmed });
    }
    setSessionEditingId(null);
    setSessionLabelDraft('');
  };

  const getProxyDraft = (s: SessionSnapshot) => {
    const existing = proxyDraftMap[s.id];
    if (existing) return existing;
    return {
      protocol: (s.proxyConfig?.protocol || 'direct') as ProxyProtocol,
      host: s.proxyConfig?.host || '',
      port: s.proxyConfig?.port ? String(s.proxyConfig.port) : '',
      username: s.proxyConfig?.username || '',
      password: '',
    };
  };

  const handleSaveSessionProxy = (s: SessionSnapshot, connectAfterSave: boolean) => {
    if (!socketRef.current || !isSocketConnected) {
      setSessionsNotice({ type: 'error', text: 'Belum terhubung ke server Socket.IO.' });
      return;
    }
    const draft = getProxyDraft(s);
    const portNum = Number.parseInt(draft.port, 10);
    if (draft.protocol !== 'direct' && (!draft.host.trim() || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535)) {
      setSessionsNotice({
        type: 'error',
        text: `Isi Host dan Port (1–65535) yang valid untuk proxy ${s.label}.`,
      });
      return;
    }
    socketRef.current.emit('set_session_proxy', {
      sessionId: s.id,
      protocol: draft.protocol,
      host: draft.host.trim(),
      port: Number.isInteger(portNum) ? portNum : null,
      username: draft.username.trim(),
      password: draft.password,
      clearPassword: draft.protocol === 'direct',
      connect: connectAfterSave,
    });
    setProxyOpenMap((prev) => ({ ...prev, [s.id]: false }));
    setSessionsNotice({
      type: 'success',
      text:
        draft.protocol === 'direct'
          ? `${s.label} disetel ke koneksi Direct (tanpa proxy).`
          : `${s.label} disetel ke ${draft.protocol.toUpperCase()} (${draft.host.trim()}:${portNum})${connectAfterSave ? ' & mulai menghubungkan...' : '.'}`,
    });
  };

  const handleCheckSessionIp = (sessionId: string) => {
    if (!socketRef.current || !isSocketConnected) return;
    setIpCheckingMap((prev) => ({ ...prev, [sessionId]: true }));
    socketRef.current.emit('check_session_ip', { sessionId });
    window.setTimeout(() => {
      setIpCheckingMap((prev) => ({ ...prev, [sessionId]: false }));
    }, 9000);
  };

  const hasAnyActivePairingClock =
    pairingLoading ||
    Boolean(pairingCode) ||
    Boolean(pairingRequestedAt) ||
    Object.values(sessionPairLoading).some(Boolean) ||
    sessions.some((s) => !s.isReady && Boolean(s.pairingCode || s.pairingRequestedAt || s.pairingLoading));

  useEffect(() => {
    if (!hasAnyActivePairingClock) return;
    setPairingClockNow(Date.now());
    const id = window.setInterval(() => {
      setPairingClockNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasAnyActivePairingClock]);

  const handleRequestSessionPairing = (sessionId: string, forceRefresh = false) => {
    const sess = sessions.find((s) => s.id === sessionId);
    const raw = (sessionPairPhones[sessionId] || sess?.pairingPhone || '').trim();
    const cleaned = cleanAndFormatNumber(raw);
    if (!cleaned || !/^[1-9][0-9]{6,16}$/.test(cleaned)) {
      setSessionPairError((prev) => ({ ...prev, [sessionId]: t.pairingInvalidPhone }));
      return;
    }
    if (!socketRef.current || !isSocketConnected) return;
    setSessionPairError((prev) => ({ ...prev, [sessionId]: '' }));
    setSessionPairLoading((prev) => ({ ...prev, [sessionId]: true }));
    socketRef.current.emit('request_session_pairing_code', {
      sessionId,
      phoneNumber: raw,
      forceRefresh,
    });
  };

  const getSessionStatusInfo = (s: SessionSnapshot) => {
    if (s.isReady || s.status === 'ready') {
      return {
        label: t.sessionConnectedBadge,
        dot: 'bg-emerald-400',
        dropdownDot: '#22c55e',
        badge: 'border-[#00ff66]/50 bg-[#0d2814] text-[#00ff66]',
      };
    }
    if (s.status === 'qr' || s.isInitializing || s.status === 'initializing') {
      return {
        label: s.status === 'qr' ? t.sessionWaitingQrBadge : t.sessionConnectingBadge,
        dot: 'bg-amber-400',
        dropdownDot: '#eab308',
        badge: 'border-amber-400/50 bg-amber-950/50 text-amber-200',
      };
    }
    if (s.status === 'auth_failure') {
      return {
        label: t.sessionAuthFailedBadge,
        dot: 'bg-red-500',
        dropdownDot: '#ef4444',
        badge: 'border-red-500/50 bg-red-950/50 text-red-200',
      };
    }
    if (s.status === 'disconnected') {
      return {
        label: t.sessionDisconnectedBadge,
        dot: 'bg-red-500',
        dropdownDot: '#ef4444',
        badge: 'border-red-400/40 bg-red-950/40 text-red-200',
      };
    }
    if (s.hasSavedAuth || s.everConnected) {
      return {
        label: t.sessionSavedBadge,
        dot: 'bg-red-500',
        dropdownDot: '#ef4444',
        badge: 'border-[#1e5c31] bg-[#081a0c] text-[#86efac]',
      };
    }
    return {
      label: t.sessionEmptyBadge,
      dot: 'bg-red-500',
      dropdownDot: '#ef4444',
      badge: 'border-zinc-700 bg-zinc-900/60 text-zinc-400',
    };
  };

  const getPingBadgeInfo = (s: SessionSnapshot) => {
    const ms = typeof s.latencyMs === 'number' && Number.isFinite(s.latencyMs) ? Math.round(s.latencyMs) : null;
    if (!s.isReady || ms === null) {
      return { text: '--', tone: 'text-zinc-500', title: 'Ping ke 8.8.8.8 belum tersedia' };
    }
    if (ms <= 150) {
      return { text: `${ms} ms`, tone: 'text-emerald-400', title: `Ping ke 8.8.8.8 kuat (${ms} ms)` };
    }
    if (ms <= 400) {
      return { text: `${ms} ms`, tone: 'text-amber-400', title: `Ping ke 8.8.8.8 sedang (${ms} ms)` };
    }
    return { text: `${ms} ms`, tone: 'text-red-400', title: `Ping ke 8.8.8.8 lemah (${ms} ms)` };
  };

  const handleExportSavedContacts = () => {
    if (!socketRef.current || !isSocketConnected) {
      setSessionsNotice({ type: 'error', text: 'Belum terhubung ke server Socket.IO.' });
      return;
    }
    const targetSession =
      (activeSessionObj && activeSessionObj.isReady ? activeSessionObj : null) ||
      sessions.find((s) => s.isReady) ||
      null;
    if (!targetSession && !isWhatsAppReady) {
      setSessionsNotice({
        type: 'error',
        text: 'Belum ada sesi WhatsApp yang terhubung. Hubungkan minimal satu sesi terlebih dahulu.',
      });
      return;
    }
    setSessionsNotice(null);
    setContactsExportLoading(true);
    socketRef.current.emit('get_saved_contacts', {
      sessionId: targetSession ? targetSession.id : activeSessionId,
    });
  };

  const handleRefreshSessionsPing = () => {
    if (!socketRef.current || !isSocketConnected) return;
    setPingRefreshing(true);
    socketRef.current.emit('sessions_ping');
    setTimeout(() => setPingRefreshing(false), 4500);
  };

  const getExternalAuthUrl = (sessionId: string) => {
    const base = (backendUrl || '').replace(/\/+$/, '');
    return `${base}/external-auth?session=${encodeURIComponent(sessionId)}`;
  };

  const activeSessionObj = sessions.find((s) => s.id === activeSessionId) || null;

  const renderSessionSelectorBar = (selectId: string) => {
    const list: SessionSnapshot[] =
      sessions.length > 0
        ? sessions
        : [1, 2, 3, 4, 5, 6].map((n) => ({
            id: `session-${n}`,
            slot: n,
            label: t.sessionSlotLabel(n),
            phoneDigits: null,
            pushname: null,
            everConnected: false,
            lastConnectedAt: null,
            lastDisconnectedAt: null,
            lastDisconnectReason: null,
            status: 'idle' as SessionStatus,
            isReady: false,
            isInitializing: false,
            isActive: n === 1,
            hasSavedAuth: false,
            qrCodeUrl: null,
            pairingCode: null,
            pairingPhone: null,
            pairingRequestedAt: null,
            pairingLoading: false,
            latencyMs: null,
            pingCheckedAt: null,
          }));
    const currentItem = list.find((s) => s.id === activeSessionId) || list[0];
    const currentInfo = getSessionStatusInfo(currentItem);
    const currentPing = getPingBadgeInfo(currentItem);
    const isOpen = openSessionDropdownId === selectId;

    return (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 text-xs text-[#6ee7a0]/85 min-w-0">
          <Layers className="h-4 w-4 shrink-0 text-[#00ff66]" />
          <span className="truncate">
            {activeSessionObj
              ? `${activeSessionObj.label}${activeSessionObj.phoneDigits ? ` (+${activeSessionObj.phoneDigits})` : ''}`
              : activeSessionId}
          </span>
          <button
            type="button"
            onClick={() => setActivePage('sessions')}
            className="ml-1 shrink-0 font-semibold text-[#00ff66] underline-offset-2 hover:underline"
          >
            {t.navSessions}
          </button>
        </div>
        <div
          className="relative flex items-center justify-end gap-2 self-end sm:self-auto"
          data-session-dropdown-root
        >
          <span className="whitespace-nowrap text-[11px] font-semibold text-[#86efac]">
            {t.sessionSelectLabel}:
          </span>
          <div className="relative">
            <button
              id={selectId}
              type="button"
              disabled={!isSocketConnected}
              aria-haspopup="listbox"
              aria-expanded={isOpen}
              onClick={() => setOpenSessionDropdownId(isOpen ? null : selectId)}
              className="matrix-input flex min-w-[235px] max-w-[320px] items-center justify-between gap-2.5 rounded-lg px-3 py-1.5 text-left text-xs font-semibold text-[#ecfdf5] disabled:opacity-50"
            >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${currentInfo.dot}`}
                    aria-hidden="true"
                  />
                  <span className="text-sm leading-none" title={currentItem.ipInfo?.countryName || currentItem.ipInfo?.publicIp || t.sessionIpUnknown}>
                    {countryCodeToFlag(currentItem.ipInfo?.countryCode)}
                  </span>
                  <span className="truncate">
                    {currentItem.label}
                    {currentItem.phoneDigits ? ` · +${currentItem.phoneDigits}` : ''}
                  </span>
                  {currentItem.proxyConfig?.enabled && (
                    <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-300">
                      {currentItem.proxyConfig.protocol}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 text-[10.5px] font-mono font-semibold tabular-nums ${currentPing.tone}`}
                    title={currentPing.title}
                  >
                    <Wifi className="h-3 w-3" />
                    {currentPing.text}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#86efac] transition-transform ${isOpen ? 'rotate-180' : ''}`}
                  />
                </span>
              </button>

            {isOpen && (
              <div
                role="listbox"
                aria-labelledby={selectId}
                className="absolute right-0 z-50 mt-1.5 w-[335px] max-w-[92vw] overflow-hidden rounded-xl border border-[#1e5c31] bg-[#040c06] shadow-[0_14px_38px_rgba(0,0,0,0.68)]"
              >
                <div className="flex items-center justify-between border-b border-[#184a27] px-3 py-2 text-[10.5px] text-[#86efac]">
                  <span className="font-semibold">Pilih Sesi (Ping 8.8.8.8)</span>
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      handleRefreshSessionsPing();
                    }}
                    title="Ukur ulang ping koneksi sesi ke 8.8.8.8"
                    className="inline-flex items-center gap-1 text-[#00ff66] hover:underline"
                  >
                    <RefreshCw className={`h-3 w-3 ${pingRefreshing ? 'animate-spin' : ''}`} />
                    Cek Ping
                  </button>
                </div>
                <div className="divide-y divide-[#103018]">
                  {list.map((s) => {
                    const info = getSessionStatusInfo(s);
                    const ping = getPingBadgeInfo(s);
                    const selected = s.id === activeSessionId;
                    const flag = countryCodeToFlag(s.ipInfo?.countryCode);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        onClick={() => {
                          setOpenSessionDropdownId(null);
                          handleSwitchSession(s.id, true);
                        }}
                        className={`flex w-full items-center justify-between gap-2.5 px-3 py-2.5 text-left text-xs transition-colors ${
                          selected
                            ? 'bg-[#0d2814] text-[#ecfdf5]'
                            : 'text-[#d1fae5] hover:bg-[#081a0c]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${info.dot}`}
                            aria-hidden="true"
                          />
                          <span className="text-base leading-none shrink-0" title={s.ipInfo?.countryName || ''}>
                            {flag}
                          </span>
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5 truncate font-semibold">
                              <span className="truncate">
                                {s.label}
                                {s.phoneDigits ? ` · +${s.phoneDigits}` : ''}
                              </span>
                              {s.proxyConfig?.enabled ? (
                                <span className="shrink-0 rounded bg-cyan-500/20 px-1 py-0.2 text-[9px] font-bold uppercase text-cyan-300">
                                  {s.proxyConfig.protocol}
                                </span>
                              ) : (
                                <span className="shrink-0 rounded bg-zinc-800 px-1 py-0.2 text-[9px] text-zinc-400">
                                  Direct
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-[10.5px] text-[#86efac]/75">
                              {info.label}
                              {s.ipInfo?.publicIp
                                ? ` · ${s.ipInfo.city ? `${s.ipInfo.city}, ` : ''}${s.ipInfo.countryCode || ''} (${s.ipInfo.publicIp})`
                                : ''}
                            </span>
                          </span>
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 font-mono text-[10.5px] font-semibold tabular-nums ${ping.tone}`}
                          title={ping.title}
                        >
                          <Wifi className="h-3 w-3" />
                          {ping.text}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const openConfirm = (
    title: string,
    description: string,
    confirmLabel: string,
    onConfirm: () => void,
    destructive = true,
  ) => {
    setConfirmState({ open: true, title, description, confirmLabel, destructive, onConfirm });
  };

  const severityStyle = (severity: BugFixItem['severity']) => {
    if (severity === 'Kritis') return 'text-red-400 font-semibold';
    if (severity === 'Tinggi') return 'text-amber-400 font-semibold';
    return 'text-[#4ade80] font-medium';
  };

  const renderRowsTable = (rows: ScanRow[]) => {
    const galleryItems: PhotoPreviewItem[] = rows
      .filter((r) => Boolean(r.profilePicUrl) && !brokenPics[`${r.index}-${r.originalNumber}`])
      .map((r) => {
        const digits = r.waLinkDigits || cleanAndFormatNumber(r.originalNumber);
        return {
          url: r.profilePicUrl as string,
          label: r.originalNumber,
          subtitle: r.isRegistered ? t.registered : t.notRegistered,
          waLinkDigits: digits && /^[0-9]+$/.test(digits) ? digits : undefined,
        };
      });

    return (
      <div className="max-h-72 overflow-auto rounded-lg border border-[#184a27] bg-[#040c06]">
        <table className="w-full text-xs">
          <thead className="sticky top-0 z-10 border-b border-[#184a27] bg-[#091a0d]">
            <tr>
              <th className="w-12 whitespace-nowrap px-3 py-2 text-left font-semibold text-[#86efac]">{t.colNo}</th>
              <th className="w-14 whitespace-nowrap px-3 py-2 text-left font-semibold text-[#86efac]">{t.colPhoto}</th>
              <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-[#86efac]">{t.colPhone}</th>
              <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-[#86efac]">{t.colStatus}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#103019]">
            {rows.map((row) => {
              const picKey = `${row.index}-${row.originalNumber}`;
              const formattedDigits = row.waLinkDigits || cleanAndFormatNumber(row.originalNumber);
              const galleryIdx = galleryItems.findIndex(
                (item) => item.url === row.profilePicUrl && item.label === row.originalNumber,
              );
              return (
                <tr key={picKey} className="hover:bg-[#0b2010]">
                  <td className="whitespace-nowrap px-3 py-2 text-[#6ee7a0]/70 tabular-nums">{row.index}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {row.profilePicUrl && !brokenPics[picKey] ? (
                      <button
                        type="button"
                        onClick={() => openPhotoPreview(galleryItems, galleryIdx >= 0 ? galleryIdx : 0)}
                        title={t.viewPhoto}
                        aria-label={`${t.viewPhoto} ${row.originalNumber}`}
                        className="group relative inline-flex cursor-zoom-in rounded-full focus:outline-none focus:ring-2 focus:ring-[#00ff66]"
                      >
                        <img
                          src={row.profilePicUrl}
                          alt={`WhatsApp ${row.originalNumber}`}
                          referrerPolicy="no-referrer"
                          onError={() => setBrokenPics((prev) => ({ ...prev, [picKey]: true }))}
                          className="h-8 w-8 rounded-full border border-[#1d5b30] object-cover transition group-hover:scale-110 group-hover:border-[#00ff66]"
                        />
                      </button>
                    ) : (
                      <div
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-dashed border-[#1d5b30]/80 bg-[#08190d] text-[10px] text-[#4f7f5f]"
                        aria-hidden="true"
                      >
                        -
                      </div>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                    {formattedDigits && /^[0-9]+$/.test(formattedDigits) ? (
                      <a
                        href={`https://wa.me/${formattedDigits}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#00ff66] hover:underline"
                      >
                        {row.originalNumber}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      row.originalNumber
                    )}
                  </td>
                  <td
                    title={row.detail || undefined}
                    className={`whitespace-nowrap px-3 py-2 font-semibold ${
                      row.isError
                        ? 'text-amber-300'
                        : row.isRegistered
                          ? 'text-[#00ff66]'
                          : 'text-red-400'
                    }`}
                  >
                    {row.isError ? t.statusError : row.isRegistered ? t.statusExists : t.statusNotExists}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const totalUnreadInbox = useMemo(
    () => inboxChats.reduce((sum, c) => sum + (c.unreadCount > 0 ? c.unreadCount : 0), 0),
    [inboxChats],
  );

  const formatMessageDateLabel = (sec: number) => {
    if (!sec) return '';
    const d = new Date(sec * 1000);
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const msgDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((todayStart - msgDayStart) / 86400000);
    if (diffDays === 0) return t.inboxToday;
    if (diffDays === 1) return t.inboxYesterday;
    return d.toLocaleDateString(lang === 'en' ? 'en-US' : 'id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  const getValidDisplayPhoneDigits = (
    chatId?: string | null,
    phoneDigits?: string | null,
  ): string => {
    const clean = String(phoneDigits || '').replace(/[^0-9]/g, '');
    if (clean.length < 6 || clean.length > 15) return '';
    const cid = String(chatId || '').trim();
    if (cid.endsWith('@lid')) {
      const lidUser = String(cid.split('@')[0] || '').replace(/[^0-9]/g, '');
      if (lidUser && clean === lidUser) return '';
    }
    return clean;
  };

  const getSafeChatDisplayName = (
    chatId?: string | null,
    name?: string | null,
    phoneDigits?: string | null,
  ): string => {
    const rawName = String(name || '').trim();
    const cid = String(chatId || '').trim();
    const validDigits = getValidDisplayPhoneDigits(cid, phoneDigits);
    if (cid.endsWith('@lid')) {
      const lidUser = String(cid.split('@')[0] || '').replace(/[^0-9]/g, '');
      if (lidUser && (!rawName || rawName.replace(/[^0-9]/g, '') === lidUser)) {
        return validDigits ? `+${validDigits}` : lang === 'en' ? 'WhatsApp Contact' : 'Kontak WhatsApp';
      }
    }
    return rawName || (validDigits ? `+${validDigits}` : lang === 'en' ? 'WhatsApp Contact' : 'Kontak WhatsApp');
  };

  const filteredInboxChats = useMemo(() => {
    const q = inboxSearchQuery.trim().toLowerCase();
    const qDigits = q.replace(/[^0-9]/g, '');
    return inboxChats.filter((c) => {
      if (inboxFilter === 'unread' && !(c.unreadCount > 0)) return false;
      if (inboxFilter === 'groups' && !c.isGroup) return false;
      if (!q) return true;
      const validPhone = getValidDisplayPhoneDigits(c.id, c.phoneDigits);
      const safeName = getSafeChatDisplayName(c.id, c.name, validPhone);
      return (
        safeName.toLowerCase().includes(q) ||
        (qDigits.length > 0 && validPhone.includes(qDigits)) ||
        c.lastMessagePreview.toLowerCase().includes(q)
      );
    });
  }, [inboxChats, inboxSearchQuery, inboxFilter, lang]);

  // Kontak tersimpan yang cocok dengan kotak pencarian utama (muncul langsung di bawah daftar chat)
  const matchingContactsInMainSearch = useMemo(() => {
    const q = inboxSearchQuery.trim().toLowerCase();
    if (!q || inboxFilter === 'calls' || inboxFilter === 'stories' || inboxFilter === 'groups') return [];
    const qDigits = q.replace(/[^0-9]/g, '');
    const chatPhones = new Set(
      filteredInboxChats
        .map((c) => getValidDisplayPhoneDigits(c.id, c.phoneDigits))
        .filter((d) => d.length >= 8),
    );
    return inboxContacts
      .filter((c) => {
        if (chatPhones.has(c.phoneDigits)) return false;
        const nameMatch = (c.name || '').toLowerCase().includes(q);
        const digitMatch = qDigits.length > 0 && c.phoneDigits.includes(qDigits);
        return nameMatch || digitMatch;
      })
      .slice(0, 12);
  }, [inboxSearchQuery, inboxFilter, inboxContacts, filteredInboxChats]);

  // Daftar kontak di drawer Chat Baru (bug pencarian huruf vs string kosong sudah diperbaiki!)
  const groupedFabContacts = useMemo(() => {
    const q = inboxContactSearch.trim().toLowerCase();
    const qDigits = q.replace(/[^0-9]/g, '');
    const filtered = q
      ? inboxContacts.filter((c) => {
          const nameMatch = (c.name || '').toLowerCase().includes(q);
          const digitMatch = qDigits.length > 0 && c.phoneDigits.includes(qDigits);
          return nameMatch || digitMatch;
        })
      : inboxContacts;
    const buckets: Array<{ letter: string; items: InboxContact[] }> = [];
    const map = new Map<string, InboxContact[]>();
    for (const c of filtered) {
      const ch = (c.name || c.phoneDigits || '#').trim().charAt(0).toUpperCase();
      const letter = /^[A-Z]$/.test(ch) ? ch : '#';
      if (!map.has(letter)) {
        const arr: InboxContact[] = [];
        map.set(letter, arr);
        buckets.push({ letter, items: arr });
      }
      map.get(letter)!.push(c);
    }
    buckets.sort((a, b) => (a.letter === '#' ? 1 : b.letter === '#' ? -1 : a.letter.localeCompare(b.letter)));
    return buckets;
  }, [inboxContacts, inboxContactSearch]);

  const filteredGroupContacts = useMemo(() => {
    const q = groupContactSearch.trim().toLowerCase();
    const qDigits = q.replace(/[^0-9]/g, '');
    if (!q) return inboxContacts;
    return inboxContacts.filter((c) => {
      const nameMatch = (c.name || '').toLowerCase().includes(q);
      const digitMatch = qDigits.length > 0 && c.phoneDigits.includes(qDigits);
      return nameMatch || digitMatch;
    });
  }, [inboxContacts, groupContactSearch]);

  const getStoryDisplayName = useCallback(
    (g: InboxStoryGroup): string => {
      const isReadable = (v?: string | null) => {
        const s = (v || '').trim();
        return Boolean(s && s !== 'Kontak' && !/^[+0-9\s\-()]+$/.test(s));
      };
      if (isReadable(g.name)) return g.name.trim();
      const digits = (g.phoneDigits || '').replace(/[^0-9]/g, '');
      const contactMatch = inboxContacts.find(
        (c) => (digits && c.phoneDigits === digits) || c.jid === g.authorId || c.id === g.authorId,
      );
      if (contactMatch && isReadable(contactMatch.name)) return contactMatch.name.trim();
      const chatMatch = inboxChats.find(
        (c) => c.id === g.authorId || (digits && getValidDisplayPhoneDigits(c.id, c.phoneDigits) === digits),
      );
      if (chatMatch && isReadable(chatMatch.name)) return chatMatch.name.trim();
      if (digits) return `+${digits}`;
      return g.name && g.name !== 'Kontak' ? g.name : 'Kontak';
    },
    [inboxContacts, inboxChats],
  );

  const hasUnviewedStories = useMemo(
    () =>
      inboxStories.some(
        (g) => g.hasUnviewed && g.items.some((it) => !it.viewed && !it.isFromMe && !storyViewedIds[it.id]),
      ),
    [inboxStories, storyViewedIds],
  );

  // Auto-mark story viewed + prefetch next story media + keyboard/auto-advance timer
  useEffect(() => {
    if (activeStoryGroupIdx === null) return;
    const group = inboxStories[activeStoryGroupIdx];
    const item = group?.items?.[activeStoryItemIdx];
    if (!group || !item) return;

    setStoryViewedIds((prev) => {
      if (prev[item.id]) return prev;
      const next = { ...prev, [item.id]: true };
      try {
        const keys = Object.keys(next).slice(-600);
        localStorage.setItem(`wantap_viewed_story_ids_${activeSessionIdRef.current}`, JSON.stringify(keys));
      } catch {
        // ignore quota errors
      }
      return next;
    });

    const curCache = storyMediaCache[item.id];
    // Pastikan media item saat ini dimuat terlebih dahulu (jangan rebutan bandwidth dengan prefetch)
    if (item.hasMedia && !curCache && socketRef.current && isSocketConnected && isWhatsAppReady) {
      setStoryMediaCache((prev) => ({ ...prev, [item.id]: { loading: true } }));
      socketRef.current.emit('inbox_get_story_media', { storyId: item.id });
    }
    // Prefetch 1 story berikutnya HANYA setelah media saat ini selesai dimuat (atau jika item saat ini teks)
    const curReady = !item.hasMedia || Boolean(curCache && !curCache.loading);
    const nextItem =
      group.items[activeStoryItemIdx + 1] || inboxStories[activeStoryGroupIdx + 1]?.items?.[0];
    if (
      curReady &&
      nextItem &&
      nextItem.hasMedia &&
      !storyMediaCache[nextItem.id] &&
      socketRef.current &&
      isSocketConnected &&
      isWhatsAppReady
    ) {
      setStoryMediaCache((prev) => ({ ...prev, [nextItem.id]: { loading: true } }));
      socketRef.current.emit('inbox_get_story_media', { storyId: nextItem.id });
    }

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveStoryGroupIdx(null);
      } else if (e.key === 'ArrowRight') {
        if (activeStoryItemIdx + 1 < group.items.length) setActiveStoryItemIdx((v) => v + 1);
        else if (activeStoryGroupIdx + 1 < inboxStories.length) {
          setActiveStoryGroupIdx((v) => (v === null ? null : v + 1));
          setActiveStoryItemIdx(0);
        } else {
          setActiveStoryGroupIdx(null);
        }
      } else if (e.key === 'ArrowLeft') {
        if (activeStoryItemIdx > 0) setActiveStoryItemIdx((v) => v - 1);
        else if (activeStoryGroupIdx > 0) {
          const prevG = inboxStories[activeStoryGroupIdx - 1];
          setActiveStoryGroupIdx(activeStoryGroupIdx - 1);
          setActiveStoryItemIdx(Math.max(0, (prevG?.items?.length || 1) - 1));
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        setStoryPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', handleKey);

    // Auto-advance setiap 5.5 detik untuk story teks / foto (video memakai onEnded)
    const isVideo = item.type === 'video' || Boolean(storyMediaCache[item.id]?.mimetype?.startsWith('video/'));
    const waitingMedia = item.hasMedia && !storyMediaCache[item.id]?.dataUrl && !storyMediaCache[item.id]?.error;
    let timerId: number | null = null;
    if (!storyPaused && !isVideo && !waitingMedia) {
      timerId = window.setTimeout(() => {
        if (activeStoryItemIdx + 1 < group.items.length) {
          setActiveStoryItemIdx((v) => v + 1);
        } else if (activeStoryGroupIdx + 1 < inboxStories.length) {
          setActiveStoryGroupIdx((v) => (v === null ? null : v + 1));
          setActiveStoryItemIdx(0);
        } else {
          setActiveStoryGroupIdx(null);
        }
      }, 5500);
    }

    return () => {
      window.removeEventListener('keydown', handleKey);
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeStoryGroupIdx, activeStoryItemIdx, inboxStories, storyMediaCache, storyPaused, isSocketConnected, isWhatsAppReady]);

  const filteredInboxCalls = useMemo(() => {
    const q = inboxSearchQuery.trim().toLowerCase();
    const qDigits = q.replace(/[^0-9]/g, '');
    return inboxCalls.filter((c) => {
      if (!q) return true;
      const validPhone = getValidDisplayPhoneDigits(c.chatId, c.phoneDigits);
      const safeName = getSafeChatDisplayName(c.chatId, c.name, validPhone);
      return safeName.toLowerCase().includes(q) || (qDigits.length > 0 && validPhone.includes(qDigits));
    });
  }, [inboxCalls, inboxSearchQuery, lang]);

  const activeChatPhotoGallery = useMemo<PhotoPreviewItem[]>(() => {
    const activeValidDigits = getValidDisplayPhoneDigits(activeChatInfo?.id, activeChatInfo?.phoneDigits);
    const activeSafeName = getSafeChatDisplayName(activeChatInfo?.id, activeChatInfo?.name, activeValidDigits);
    return inboxMessages
      .filter((m) => m.hasMedia && (m.type === 'image' || m.type === 'sticker'))
      .map((m) => {
        const media = inboxMediaMap[m.id];
        if (!media?.dataUrl) return null;
        const senderValidDigits = getValidDisplayPhoneDigits(m.chatId, m.senderPhone) || activeValidDigits;
        return {
          url: media.dataUrl,
          label: m.fromMe ? t.inboxYou : m.senderName || activeSafeName || t.inboxChatPhoto,
          subtitle: m.body || formatMessageTime(m.timestamp),
          waLinkDigits: senderValidDigits || undefined,
          allowDataImage: true,
        } as PhotoPreviewItem;
      })
      .filter((item): item is PhotoPreviewItem => item !== null);
  }, [inboxMessages, inboxMediaMap, activeChatInfo, t.inboxYou, t.inboxChatPhoto, lang]);

  // Kelompokkan gambar berurutan dari pengirim yang sama (dalam 2 menit) menjadi satu album dengan indikator jumlah
  const groupedInboxItems = useMemo(() => {
    const groups: Array<{
      key: string;
      msg: InboxMessage;
      albumMessages: InboxMessage[];
      lastIdx: number;
    }> = [];
    for (let i = 0; i < inboxMessages.length; i += 1) {
      const m = inboxMessages[i];
      const isPlainImage = m.hasMedia && m.type === 'image';
      const prev = groups[groups.length - 1];
      if (isPlainImage && prev && prev.msg.hasMedia && prev.msg.type === 'image') {
        const sameSender =
          prev.msg.fromMe === m.fromMe &&
          (prev.msg.senderPhone || '') === (m.senderPhone || '') &&
          (prev.msg.senderName || '') === (m.senderName || '');
        const lastInGroup = prev.albumMessages[prev.albumMessages.length - 1];
        const tsDiff = Math.abs((m.timestamp || 0) - (lastInGroup.timestamp || 0));
        if (sameSender && tsDiff <= 120) {
          prev.albumMessages.push(m);
          prev.lastIdx = i;
          continue;
        }
      }
      groups.push({
        key: m.id,
        msg: m,
        albumMessages: [m],
        lastIdx: i,
      });
    }
    return groups;
  }, [inboxMessages]);

  const handleRefreshInboxChats = () => {
    if (!socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    clearInboxAutoRetry();
    setInboxLoadingChats(true);
    setInboxLoadProgress({
      percent: 8,
      message: 'Menyegarkan daftar percakapan dari WhatsApp...',
      current: 0,
      total: 0,
    });
    setInboxError('');
    socketRef.current.emit('inbox_get_chats');
    setInboxLoadingCalls(true);
    socketRef.current.emit('inbox_get_calls');
  };

  const handleSelectInboxChat = (chat: InboxChat) => {
    if (!socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    setActiveChatId(chat.id);
    setActiveChatInfo(chat);
    setInboxMessages([]);
    setInboxLimit(40);
    setInboxHasMore(false);
    setInboxReplyTarget(null);
    setStagedAttachment(null);
    setShowAttachMenu(false);
    setInboxError('');
    setInboxLoadingMessages(true);
    setMobileShowChatPanel(true);
    skipAutoScrollRef.current = false;
    setInboxChats((prev) => prev.map((c) => (c.id === chat.id ? { ...c, unreadCount: 0 } : c)));
    socketRef.current.emit('inbox_get_messages', { chatId: chat.id, limit: 40 });
  };

  const handleOpenCallChat = (call: InboxCallLogEntry) => {
    const existing = inboxChats.find((c) => c.id === call.chatId);
    if (existing) {
      handleSelectInboxChat(existing);
      return;
    }
    if (!socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    const fallbackChat: InboxChat = {
      id: call.chatId,
      name: call.name,
      phoneDigits: call.phoneDigits,
      isGroup: call.chatId.endsWith('@g.us'),
      profilePicUrl: call.profilePicUrl,
      unreadCount: 0,
      timestamp: call.timestamp,
      lastMessagePreview: '',
      lastMessageFromMe: false,
      lastMessageAck: null,
    };
    handleSelectInboxChat(fallbackChat);
  };

  const handleOpenChatByPhone = (rawPhoneInput?: string) => {
    const raw = (rawPhoneInput ?? inboxOpenPhone).trim();
    if (!raw || !socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    setActivePage('inbox');
    setInboxError('');
    setInboxLoadingMessages(true);
    setMobileShowChatPanel(true);
    skipAutoScrollRef.current = false;
    socketRef.current.emit('inbox_open_chat_by_phone', { phoneNumber: raw });
  };

  const handleRunServerTask = async (task: 'update' | 'setup' | 'install_legacy' | 'build' | 'git_update') => {
    if (npmUpdateState.running) return;
    const base = (backendUrl || '').replace(/\/+$/, '');
    const endpoint =
      task === 'setup'
        ? '/api/system/setup-and-start'
        : task === 'install_legacy'
          ? '/api/system/install-legacy'
          : task === 'build'
            ? '/api/system/npm-build'
            : task === 'git_update'
              ? '/api/system/git-update'
              : '/api/system/npm-update';
    const startMsg =
      task === 'setup'
        ? t.setupStartingBtn
        : task === 'install_legacy'
          ? t.installLegacyRunningBtn
          : task === 'build'
            ? t.npmBuildingBtn
            : task === 'git_update'
              ? t.gitUpdatingBtn
              : t.npmUpdatingBtn;
    const startCmd =
      task === 'setup'
        ? '$ npm run setup && npm start\n'
        : task === 'install_legacy'
          ? '$ npm install --no-save --legacy-peer-deps whatsapp-web.js qrcode-terminal\n'
          : task === 'build'
            ? '$ npm run build\n'
            : task === 'git_update'
              ? '$ git update -> https://github.com/donny2806/Whatsapp-tool.git\n'
              : '$ npm update\n';
    const toastTitle =
      task === 'setup'
        ? 'Setup & Start'
        : task === 'install_legacy'
          ? 'Install Modul'
          : task === 'build'
            ? 'npm run build'
            : task === 'git_update'
              ? 'Update Versi'
              : 'Update NPM';
    npmUpdatePrevRunningRef.current = true;
    setNpmUpdateState((prev) => ({
      ...prev,
      running: true,
      task,
      status: 'running',
      message: startMsg,
      output: startCmd,
    }));
    try {
      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        running?: boolean;
        task?: 'update' | 'setup' | 'install_legacy' | 'build' | 'git_update' | null;
        status?: 'idle' | 'running' | 'done' | 'error';
        message?: string;
        output?: string;
        missingPackages?: string[];
      };
      if (data.status === 'running' || res.status === 409) {
        setNpmUpdateState((prev) => ({
          running: true,
          task: data.task ?? prev.task ?? task,
          status: 'running',
          message: data.message || prev.message || startMsg,
          output: data.output || prev.output,
          missingPackages: Array.isArray(data.missingPackages) ? data.missingPackages : prev.missingPackages,
        }));
        return;
      }
      const ok = Boolean(data.ok && data.status !== 'error');
      const finalMsg = data.message || (ok ? t.npmUpdateSuccess : t.npmUpdateFailed);
      npmUpdatePrevRunningRef.current = false;
      setNpmUpdateState((prev) => ({
        running: false,
        task: data.task ?? task,
        status: ok ? 'done' : 'error',
        message: finalMsg,
        output: data.output || '',
        missingPackages: Array.isArray(data.missingPackages) ? data.missingPackages : prev.missingPackages,
      }));
      pushToast(ok ? 'success' : 'error', finalMsg, toastTitle);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      npmUpdatePrevRunningRef.current = false;
      setNpmUpdateState((prev) => ({
        ...prev,
        running: false,
        task,
        status: 'error',
        message: `${t.npmUpdateFailed} (${errMsg})`,
        output: prev.output ? `${prev.output}\n[ERROR] ${errMsg}` : `[ERROR] ${errMsg}`,
      }));
      pushToast('error', `${t.npmUpdateFailed} (${errMsg})`, toastTitle);
    }
  };

  const handleRunNpmUpdate = () => handleRunServerTask('update');

  const handleLoadOlderMessages = () => {
    if (!activeChatId || !socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    const nextLimit = Math.min(500, inboxLimit + 40);
    setInboxLimit(nextLimit);
    setInboxLoadingMessages(true);
    skipAutoScrollRef.current = true;
    socketRef.current.emit('inbox_get_messages', { chatId: activeChatId, limit: nextLimit });
  };

  const handleRequestMedia = (msg: InboxMessage) => {
    if (!socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    setInboxMediaMap((prev) => ({
      ...prev,
      [msg.id]: { loading: true },
    }));
    socketRef.current.emit('inbox_get_media', { chatId: msg.chatId, messageId: msg.id });
  };

  const detectAttachmentKind = (file: File): AttachmentKind => {
    const mime = String(file.type || '').toLowerCase();
    const name = String(file.name || '').toLowerCase();
    if (mime.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(name)) return 'image';
    if (mime.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|3gp)$/i.test(name)) return 'video';
    if (mime.startsWith('audio/') || /\.(mp3|ogg|wav|m4a|opus|aac)$/i.test(name)) return 'audio';
    return 'document';
  };

  const stageAttachmentFile = (file: File, forcedKind?: AttachmentKind) => {
    if (file.size > 20 * 1024 * 1024) {
      setInboxError(t.inboxMediaTooLarge);
      return;
    }
    const lowerMime = String(file.type || '').split(';')[0].trim().toLowerCase();
    if (lowerMime === 'image/svg+xml' || lowerMime === 'text/html' || /\.(svg|html?)$/i.test(file.name || '')) {
      setInboxError(t.inboxFileUnsupported);
      return;
    }
    const kind = forcedKind ?? detectAttachmentKind(file);
    setInboxError('');
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (!result || commaIdx < 0) return;
      const base64Data = result.slice(commaIdx + 1);
      const fallbackMime =
        kind === 'image'
          ? 'image/png'
          : kind === 'video'
            ? 'video/mp4'
            : kind === 'audio' || kind === 'voice'
              ? 'audio/webm'
              : 'application/octet-stream';
      const mimetype = (lowerMime || fallbackMime);
      setStagedAttachment({
        kind,
        originalKind: kind,
        mimetype,
        base64Data,
        previewUrl:
          kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'voice' ? result : null,
        filename: file.name || `lampiran-${Date.now()}`,
        sizeBytes: file.size,
      });
    };
    reader.readAsDataURL(file);
  };

  const handleAttachFileSelect = (kind: AttachmentKind, files: FileList | null) => {
    setShowAttachMenu(false);
    const file = files?.[0];
    if (!file) return;
    stageAttachmentFile(file, kind);
  };

  const handleInboxDragEnter = (e: DragEvent<HTMLElement>) => {
    if (!activeChatId || !isWhatsAppReady) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDraggingMedia(true);
  };

  const handleInboxDragOver = (e: DragEvent<HTMLElement>) => {
    if (!activeChatId || !isWhatsAppReady) return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleInboxDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!activeChatId || !isWhatsAppReady) return;
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingMedia(false);
    }
  };

  const handleInboxDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingMedia(false);
    if (!activeChatId || !isWhatsAppReady) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      stageAttachmentFile(file);
    }
  };

  const handleComposerPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file') {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          stageAttachmentFile(file);
          return;
        }
      }
    }
  };

  const handleOpenMessageInfo = (msg: InboxMessage) => {
    if (!msg.fromMe) return;
    const fallbackMeta: MessageAckMeta = {
      ack: typeof msg.ack === 'number' ? msg.ack : 1,
      sentAt: msg.ackMeta?.sentAt ?? msg.timestamp ?? null,
      deliveredAt: msg.ackMeta?.deliveredAt ?? null,
      readAt: msg.ackMeta?.readAt ?? null,
    };
    const canFetch = Boolean(socketRef.current && isSocketConnected && isWhatsAppReady);
    setMessageInfoModal({
      loading: canFetch,
      message: msg,
      ackMeta: fallbackMeta,
      delivery: [],
      read: [],
      played: [],
      deliveryRemaining: 0,
      readRemaining: 0,
    });
    if (canFetch && socketRef.current) {
      socketRef.current.emit('inbox_get_message_info', { chatId: msg.chatId, messageId: msg.id });
    }
  };

  const stopMicTracksAndTimer = () => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setIsRecordingVoice(false);
    setRecordingSeconds(0);
  };

  const handleStartVoiceRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setInboxError(t.inboxMicDenied);
      return;
    }
    setShowAttachMenu(false);
    setInboxError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordingChunksRef.current = [];
      recordingDiscardRef.current = false;

      const preferredTypes = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'];
      const mimeType = preferredTypes.find((mt) => MediaRecorder.isTypeSupported(mt)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordingChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const shouldDiscard = recordingDiscardRef.current;
        const chunks = recordingChunksRef.current;
        const finalMime = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
        stopMicTracksAndTimer();
        if (shouldDiscard || chunks.length === 0) return;

        const blob = new Blob(chunks, { type: finalMime });
        if (blob.size > 20 * 1024 * 1024) {
          setInboxError(t.inboxMediaTooLarge);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const commaIdx = result.indexOf(',');
          if (!result || commaIdx < 0) return;
          const ext = finalMime.includes('ogg') ? 'ogg' : 'webm';
          setStagedAttachment({
            kind: 'voice',
            originalKind: 'voice',
            mimetype: finalMime,
            base64Data: result.slice(commaIdx + 1),
            previewUrl: result,
            filename: `${t.inboxVoiceNoteName.toLowerCase().replace(/\s+/g, '-')}-${Date.now()}.${ext}`,
            sizeBytes: blob.size,
          });
        };
        reader.readAsDataURL(blob);
      };

      recorder.start(250);
      setIsRecordingVoice(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      stopMicTracksAndTimer();
      setInboxError(t.inboxMicDenied);
    }
  };

  const handleStopVoiceRecording = (discard = false) => {
    recordingDiscardRef.current = discard;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopMicTracksAndTimer();
    }
  };

  const handleSendInboxReply = (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!activeChatId || !socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
    const text = inboxReplyText.trim();
    if (stagedAttachment) {
      setInboxSendingReply(true);
      setInboxError('');
      socketRef.current.emit('inbox_send_media', {
        chatId: activeChatId,
        mimetype: stagedAttachment.mimetype,
        data: stagedAttachment.base64Data,
        filename: stagedAttachment.filename,
        caption: text,
        quotedMessageId: inboxReplyTarget?.id || undefined,
        sendAs: stagedAttachment.kind,
      });
      return;
    }
    if (!text) return;
    setInboxSendingReply(true);
    setInboxError('');
    socketRef.current.emit('inbox_send_message', {
      chatId: activeChatId,
      text,
      quotedMessageId: inboxReplyTarget?.id || undefined,
    });
  };

  const formatCallDuration = (sec: number): string => {
    if (!sec || sec <= 0) return '';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const formatPresenceLabel = (presence?: PresenceInfo | null): string => {
    if (!presence) return t.inboxCheckingStatus;
    if (presence.state === 'composing') return t.inboxTypingNow;
    if (presence.state === 'recording') return t.inboxRecordingVoiceNow;
    if (presence.isOnline || presence.state === 'available') return t.inboxOnlineNow;
    if (presence.lastSeen && presence.lastSeen > 0) {
      const d = new Date(presence.lastSeen * 1000);
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const seenDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const diffDays = Math.round((todayStart - seenDayStart) / 86400000);
      const timeStr = d.toLocaleTimeString(lang === 'en' ? 'en-US' : 'id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      });
      if (diffDays === 0) return t.inboxLastSeenToday(timeStr);
      if (diffDays === 1) return t.inboxLastSeenYesterday(timeStr);
      const dtStr = d.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      return t.inboxLastSeenDate(dtStr);
    }
    return t.inboxOfflineHidden;
  };

  const buildAckTooltip = (ackVal: number, ackMeta?: MessageAckMeta | null): string => {
    const base =
      ackVal < 0
        ? t.inboxAckFailed
        : ackVal === 0
          ? t.inboxAckPending
          : ackVal === 1
            ? t.inboxAckSent
            : ackVal === 2
              ? t.inboxAckDelivered
              : t.inboxAckRead;
    const parts: string[] = [base];
    if (ackMeta?.deliveredAt) {
      parts.push(`${t.inboxDeliveredAtLabel}: ${formatReceiptDateTime(ackMeta.deliveredAt, lang)}`);
    }
    if (ackMeta?.readAt) {
      parts.push(`${t.inboxReadAtLabel}: ${formatReceiptDateTime(ackMeta.readAt, lang)}`);
    }
    return parts.join(' · ');
  };

  const renderAckIcon = (
    ack?: number | null,
    compact = false,
    ackMeta?: MessageAckMeta | null,
  ) => {
    const val = typeof ack === 'number' ? ack : 1;
    const cls = compact ? 'h-[15px] w-[15px]' : 'h-[14px] w-[14px]';
    const titleText = buildAckTooltip(val, ackMeta);
    if (val < 0) {
      return (
        <span title={titleText} className="inline-flex shrink-0 items-center text-red-400">
          <AlertCircle className={cls} />
        </span>
      );
    }
    if (val === 0) {
      return (
        <span title={titleText} className="inline-flex shrink-0 items-center text-[#8696a0]">
          <Clock className={compact ? 'h-[13px] w-[13px]' : 'h-[12px] w-[12px]'} />
        </span>
      );
    }
    if (val === 1) {
      return (
        <span title={titleText} className="inline-flex shrink-0 items-center text-[#8696a0]">
          <Check className={cls} />
        </span>
      );
    }
    if (val === 2) {
      return (
        <span title={titleText} className="inline-flex shrink-0 items-center text-[#9ca9b0]">
          <CheckCheck className={cls} />
        </span>
      );
    }
    return (
      <span title={titleText} className="inline-flex shrink-0 items-center text-[#53bdeb]">
        <CheckCheck className={cls} />
      </span>
    );
  };

  const activePageLabel =
    activePage === 'tools'
      ? t.navTools
      : activePage === 'send'
        ? t.navSend
        : activePage === 'inbox'
          ? totalUnreadInbox > 0
            ? `${t.navInbox} (${totalUnreadInbox})`
            : t.navInbox
          : activePage === 'sessions'
            ? t.navSessions
            : t.navFixes;

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#18181b] text-[#d1fae5]">
      <div className="relative z-10 flex min-h-screen flex-col">
        {/* Top Bar (Desktop 3-zone + Mobile WANTAP Dropdown) */}
        {/* Top Header with Dedicated Centered Brand Bar */}
        <header className="sticky top-0 z-30 border-b border-[#184a27] bg-[#040c06]/95 backdrop-blur">
          {/* Dedicated Centered App Name Header Bar */}
          <div className="border-b border-[#143d20]/80 bg-[#020904] px-4 py-1.5 sm:py-2 text-center">
            <div className="mx-auto flex items-center justify-center gap-2">
              <h1 className="select-none font-mono text-base font-extrabold tracking-[0.25em] text-[#00ff66] sm:text-lg sm:tracking-[0.3em]">
                {t.brand}
              </h1>
              {activePage === 'inbox' && totalUnreadInbox > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#00a884] px-1.5 text-[11px] font-bold text-[#111b21] tabular-nums">
                  {totalUnreadInbox}
                </span>
              )}
            </div>
          </div>

          <div className="mx-auto flex h-12 sm:h-14 max-w-[1440px] items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6">
            {/* Desktop Navigation */}
            <nav
              className="hidden items-center gap-1 rounded-lg border border-[#184a27] bg-[#07150a] p-1 md:flex"
              aria-label={t.navAria}
            >
              <button
                type="button"
                onClick={() => setActivePage('tools')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activePage === 'tools'
                    ? 'bg-[#00ff66] text-[#031207]'
                    : 'text-[#86efac] hover:bg-[#0d2814] hover:text-[#ecfdf5]'
                }`}
              >
                {t.navTools}
              </button>
              <button
                type="button"
                onClick={() => setActivePage('send')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activePage === 'send'
                    ? 'bg-[#00ff66] text-[#031207]'
                    : 'text-[#86efac] hover:bg-[#0d2814] hover:text-[#ecfdf5]'
                }`}
              >
                {t.navSend}
              </button>
              <button
                type="button"
                onClick={() => setActivePage('inbox')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activePage === 'inbox'
                    ? 'bg-[#00ff66] text-[#031207]'
                    : 'text-[#86efac] hover:bg-[#0d2814] hover:text-[#ecfdf5]'
                }`}
              >
                {totalUnreadInbox > 0 ? `${t.navInbox} (${totalUnreadInbox})` : t.navInbox}
              </button>
              <button
                type="button"
                onClick={() => setActivePage('sessions')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activePage === 'sessions'
                    ? 'bg-[#00ff66] text-[#031207]'
                    : 'text-[#86efac] hover:bg-[#0d2814] hover:text-[#ecfdf5]'
                }`}
              >
                {t.navSessions}
              </button>
              <button
                type="button"
                onClick={() => setActivePage('fixes')}
                className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activePage === 'fixes'
                    ? 'bg-[#00ff66] text-[#031207]'
                    : 'text-[#86efac] hover:bg-[#0d2814] hover:text-[#ecfdf5]'
                }`}
              >
                {t.navFixes}
              </button>
            </nav>

            {/* Mobile Dropdown Menu Button on the Left */}
            <div ref={mobileMenuRef} className="relative md:hidden">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-expanded={mobileMenuOpen}
                aria-haspopup="menu"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#1e5c31] bg-[#07150a] px-3 py-1.5 text-xs font-semibold text-[#ecfdf5] transition-colors hover:border-[#00ff66]"
              >
                <Menu className="h-4 w-4 text-[#00ff66]" />
                <span className="max-w-[120px] truncate">{activePageLabel}</span>
                {totalUnreadInbox > 0 && (
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#00ff66]" />
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 text-[#86efac] transition-transform ${
                    mobileMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {mobileMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-[calc(100%+8px)] z-50 w-64 overflow-hidden rounded-xl border border-[#1e5c31] bg-[#061409] p-1.5 shadow-2xl"
                >
                  <div className="space-y-1">
                    {(
                      [
                        { id: 'tools', label: t.navTools, badge: 0 },
                        { id: 'send', label: t.navSend, badge: 0 },
                        { id: 'inbox', label: t.navInbox, badge: totalUnreadInbox },
                        { id: 'sessions', label: t.navSessions, badge: 0 },
                        { id: 'fixes', label: t.navFixes, badge: 0 },
                      ] as const
                    ).map((item) => {
                      const active = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActivePage(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`flex min-h-[44px] w-full items-center justify-between rounded-lg px-3.5 py-2 text-left text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-[#00ff66] text-[#031207]'
                              : 'text-[#d1fae5] hover:bg-[#0d2814] hover:text-[#ecfdf5]'
                          }`}
                        >
                          <span>{item.label}</span>
                          {item.badge > 0 && (
                            <span
                              className={`flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold tabular-nums ${
                                active
                                  ? 'bg-[#031207] text-[#00ff66]'
                                  : 'bg-[#00a884] text-[#111b21]'
                              }`}
                            >
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="my-1.5 border-t border-[#184a27]" />

                  <div className="space-y-1">
                    {!isAppInstalled && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          handleInstallClick();
                        }}
                        className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3.5 py-2 text-left text-xs font-semibold text-[#00ff66] hover:bg-[#0d2814]"
                      >
                        <MonitorDown className="h-4 w-4" />
                        <span>{t.installPc}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setServerDraft(backendUrl);
                        setServerError('');
                        setServerModalOpen(true);
                      }}
                      className="flex min-h-[44px] w-full items-center justify-between rounded-lg px-3.5 py-2 text-left text-xs font-medium text-[#86efac] hover:bg-[#0d2814]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Server className="h-4 w-4" />
                        {t.serverUrl}
                      </span>
                      <span className="text-[11px] text-[#6ee7a0]/80 tabular-nums">
                        {t.online}: {onlineCount}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right Utilities (Notifications + Theme Toggle + Desktop full + Language selector) */}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
              <button
                type="button"
                onClick={() => (notifPanelOpen ? setNotifPanelOpen(false) : openNotifPanel())}
                aria-expanded={notifPanelOpen}
                aria-label={t.notifLogBtnLabel}
                title={t.notifLogTitle}
                className={`relative inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  notifPanelOpen
                    ? 'border-[#00ff66] bg-[#00ff66] text-[#031207]'
                    : 'border-[#1e5c31] bg-[#07150a] text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]'
                }`}
              >
                <Bell className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">{t.notifLogBtnLabel}</span>
                {unreadNotifCount > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9.5px] font-extrabold leading-none text-white shadow tabular-nums">
                    {unreadNotifCount > 99 ? '99+' : unreadNotifCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setUiPanelOpen((v) => !v)}
                aria-expanded={uiPanelOpen}
                title={t.uiPanelTitle}
                className={`relative inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                  uiPanelOpen || hasCustomUiColors
                    ? 'border-[#00ff66] bg-[#00ff66] text-[#031207]'
                    : 'border-[#1e5c31] bg-[#07150a] text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]'
                }`}
              >
                <Palette className="h-3.5 w-3.5 shrink-0" />
                <span>{t.uiBtnLabel}</span>
              </button>
              <div
                className="inline-flex items-center rounded-lg border border-[#1e5c31] bg-[#07150a] p-0.5 text-[11px] font-bold"
                role="group"
                aria-label="Language"
              >
                <button
                  type="button"
                  onClick={() => switchLang('id')}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    lang === 'id' ? 'bg-[#00ff66] text-[#031207]' : 'text-[#86efac] hover:text-[#ecfdf5]'
                  }`}
                >
                  ID
                </button>
                <button
                  type="button"
                  onClick={() => switchLang('en')}
                  className={`rounded-md px-2 py-1 transition-colors ${
                    lang === 'en' ? 'bg-[#00ff66] text-[#031207]' : 'text-[#86efac] hover:text-[#ecfdf5]'
                  }`}
                >
                  EN
                </button>
              </div>
              <span className="hidden text-xs text-[#6ee7a0] tabular-nums lg:inline">
                {t.online}: {onlineCount}
              </span>
              {!isAppInstalled && (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00ff66] px-3 py-1.5 text-xs font-bold text-[#031207] transition-colors hover:bg-[#34ff85] md:inline-flex"
                >
                  <MonitorDown className="h-3.5 w-3.5" />
                  {t.installPc}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setServerDraft(backendUrl);
                  setServerError('');
                  setServerModalOpen(true);
                }}
                className="hidden items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-medium text-[#86efac] transition-colors hover:border-[#00ff66] hover:text-[#00ff66] md:inline-flex"
              >
                <Server className="h-3.5 w-3.5" />
                {t.serverUrl}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-3 sm:p-6">

          {activePage === 'tools' ? (
            <div className="space-y-6">
              {/* Bar Pilih Sesi WhatsApp (Pojok Kanan Atas Halaman Semua Alat) */}
              {renderSessionSelectorBar('tools-session-select')}

              {/* Bar Status Koneksi, QR Code (Diperbesar & Tengah di Mobile), serta Tautan Nomor HP */}
              <section className="matrix-panel rounded-xl p-5">
                {!isWhatsAppReady && (
                  <div className="mb-4 flex flex-wrap items-center justify-center gap-2 border-b border-[#184a27] pb-3 md:justify-start">
                    <button
                      type="button"
                      onClick={() => setLinkMethod('qr')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        linkMethod === 'qr'
                          ? 'bg-[#00ff66] text-[#031207]'
                          : 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                      }`}
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      {t.linkMethodQr}
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinkMethod('phone')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        linkMethod === 'phone'
                          ? 'bg-[#00ff66] text-[#031207]'
                          : 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                      }`}
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      {t.linkMethodPhone}
                    </button>
                  </div>
                )}

                <div className="flex flex-col items-center gap-5 text-center md:flex-row md:items-center md:text-left">
                  {linkMethod === 'qr' || isWhatsAppReady ? (
                    <div className="mx-auto flex h-56 w-56 shrink-0 flex-col items-center justify-center rounded-xl border border-[#1d5b30] bg-[#040c06] p-3 text-center shadow-lg sm:h-64 sm:w-64 md:mx-0">
                      {qrCodeUrl && !qrBroken ? (
                        <img
                          src={qrCodeUrl}
                          alt={t.qrAlt}
                          referrerPolicy="no-referrer"
                          onError={() => setQrBroken(true)}
                          className="h-full w-full rounded-lg bg-white p-2 object-contain"
                        />
                      ) : (
                        <div className="flex flex-col items-center gap-2.5 text-[#4ade80]/75">
                          <QrCode className="h-14 w-14 text-[#00ff66]/70" />
                          <span className="text-xs leading-snug">
                            {isWhatsAppReady
                              ? t.qrConnected
                              : engineAvailable === false
                                ? t.qrNeedLocal
                                : t.qrWaiting}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mx-auto flex w-full max-w-sm shrink-0 flex-col justify-center rounded-xl border border-[#1d5b30] bg-[#040c06] p-4 text-left md:mx-0 md:w-80">
                      <label htmlFor="pairing-phone-input" className="mb-1.5 block text-[11px] font-semibold text-[#86efac]">
                        {t.pairingPhoneLabel}
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="pairing-phone-input"
                          type="text"
                          value={pairingPhone}
                          onChange={(e) => setPairingPhone(sanitizePrefixInput(e.target.value, true))}
                          placeholder={t.pairingPhonePlaceholder}
                          className="matrix-input min-w-0 flex-1 rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={!isSocketConnected || engineAvailable === false || pairingLoading}
                          onClick={() => {
                            const digits = pairingPhone.replace(/[^0-9]/g, '');
                            if (digits.length < 7 || digits.length > 16) {
                              setPairingError(t.pairingInvalidPhone);
                              return;
                            }
                            setPairingError('');
                            setPairingLoading(true);
                            setPairingRequestedAt(Date.now());
                            socketRef.current?.emit('request_pairing_code', { phoneNumber: pairingPhone.trim() });
                          }}
                          className="shrink-0 whitespace-nowrap rounded-lg bg-[#00ff66] px-3 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {pairingLoading ? t.pairingGettingCode : t.pairingGetCode}
                        </button>
                      </div>

                      {(() => {
                        const activePairPhone = (pairingPhone || activeSessionObj?.pairingPhone || '').trim();
                        const hasPairPhone = activePairPhone.replace(/[^0-9]/g, '').length >= 7;
                        const pairElapsedSec = pairingRequestedAt
                          ? Math.max(0, Math.floor((pairingClockNow - pairingRequestedAt) / 1000))
                          : 0;
                        const isOver5Min = Boolean(pairingRequestedAt && pairElapsedSec >= 300);
                        return (
                          <>
                            {(hasPairPhone || Boolean(pairingCode)) && (
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                                <button
                                  type="button"
                                  disabled={!isSocketConnected || engineAvailable === false || pairingLoading || !hasPairPhone}
                                  onClick={() => {
                                    const digits = activePairPhone.replace(/[^0-9]/g, '');
                                    if (digits.length < 7 || digits.length > 16) {
                                      setPairingError(t.pairingInvalidPhone);
                                      return;
                                    }
                                    setPairingError('');
                                    setPairingLoading(true);
                                    setPairingRequestedAt(Date.now());
                                    socketRef.current?.emit('request_pairing_code', {
                                      phoneNumber: activePairPhone,
                                      forceRefresh: true,
                                    });
                                  }}
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                                    isOver5Min
                                      ? 'border-amber-400 bg-amber-950/70 text-amber-200 hover:bg-amber-900/70'
                                      : 'border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66] hover:text-[#ecfdf5]'
                                  }`}
                                >
                                  <RefreshCw className={`h-3 w-3 ${pairingLoading ? 'animate-spin' : ''}`} />
                                  {pairingLoading ? t.pairingRefreshingCode : t.pairingRefreshCode}
                                </button>
                                {pairingRequestedAt && (
                                  <span
                                    className={`text-[10.5px] font-mono tabular-nums ${
                                      isOver5Min ? 'text-amber-300 font-semibold' : 'text-[#6ee7a0]/75'
                                    }`}
                                  >
                                    {t.pairingTimerLabel(pairElapsedSec)}
                                  </span>
                                )}
                              </div>
                            )}
                            {isOver5Min && (
                              <p className="mt-1.5 rounded-md border border-amber-500/40 bg-amber-950/45 px-2.5 py-1.5 text-[10.5px] leading-snug text-amber-200">
                                {t.pairingOver5MinHint}
                              </p>
                            )}
                          </>
                        );
                      })()}

                      {engineAvailable === false && (
                        <p className="mt-2 text-[11px] text-amber-300/90">{t.pairingNeedLocalHint}</p>
                      )}
                      {pairingError && <p className="mt-2 text-[11px] text-red-400">{pairingError}</p>}

                      {pairingCode && (
                        <div className="mt-3 rounded-lg border border-[#00ff66]/45 bg-[#052611]/85 p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10.5px] font-medium text-[#a7f3d0]">{t.pairingCodeLabel}</span>
                            <button
                              type="button"
                              onClick={() => copyText('pair-code', pairingCode)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00ff66] hover:underline"
                            >
                              {copiedKey === 'pair-code' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'pair-code' ? t.copied : t.copy}
                            </button>
                          </div>
                          <p className="mt-1.5 text-center font-mono text-2xl font-bold tracking-[0.22em] text-[#00ff66] tabular-nums">
                            {pairingCode.length === 8 && !pairingCode.includes('-')
                              ? `${pairingCode.slice(0, 4)}-${pairingCode.slice(4)}`
                              : pairingCode}
                          </p>
                        </div>
                      )}

                      <p className="mt-2.5 text-[11px] leading-relaxed text-[#6ee7a0]/80">{t.pairingStepsHint}</p>
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-center gap-2 text-sm md:justify-start">
                      <span className="text-[#86efac]/80">{t.waStatusLabel}</span>
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#ecfdf5]">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            connectionTone === 'ready'
                              ? 'bg-[#00ff66]'
                              : connectionTone === 'pending'
                                ? 'bg-amber-400'
                                : 'bg-red-500'
                          }`}
                        />
                        {translateServerStatus(connectionLabel, lang)}
                      </span>
                      <span aria-hidden="true" className="text-[#215c34]">·</span>
                      <span className="truncate text-xs text-[#6ee7a0]/80">{backendUrl}</span>
                    </div>

                    <p className="max-w-3xl text-xs leading-relaxed text-[#a7f3d0]/85">
                      {translateServerStatus(statusMessage, lang)}
                    </p>

                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1 md:justify-start">
                      {engineAvailable === false ? (
                        <>
                          {backendUrl !== 'http://localhost:3000' && (
                            <button
                              type="button"
                              onClick={() => {
                                const localUrl = 'http://localhost:3000';
                                setServerDraft(localUrl);
                                setBackendUrl(localUrl);
                                window.localStorage.setItem('wa_tool_backend_url', localUrl);
                                setServerError('');
                              }}
                              className="whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] transition-colors hover:bg-[#34ff85]"
                            >
                              {t.useLocalhost}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!isSocketConnected || npmUpdateState.running}
                            onClick={() => handleRunServerTask('setup')}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] transition-colors hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {npmUpdateState.running && npmUpdateState.task === 'setup' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Power className="h-3.5 w-3.5" />
                            )}
                            {npmUpdateState.running && npmUpdateState.task === 'setup'
                              ? t.setupStartingBtn
                              : t.setupStartBtn}
                          </button>
                          <button
                            type="button"
                            disabled={!isSocketConnected || npmUpdateState.running}
                            onClick={() => handleRunServerTask('install_legacy')}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-500/60 bg-amber-950/60 px-4 py-2 text-xs font-semibold text-amber-200 transition-colors hover:border-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {npmUpdateState.running && npmUpdateState.task === 'install_legacy' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <PackageCheck className="h-3.5 w-3.5" />
                            )}
                            {npmUpdateState.running && npmUpdateState.task === 'install_legacy'
                              ? t.installLegacyRunningBtn
                              : t.installLegacyBtn}
                          </button>
                          <button
                            type="button"
                            onClick={() => setActivePage('fixes')}
                            className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-4 py-2 text-xs font-medium text-[#86efac] transition-colors hover:border-[#00ff66] hover:text-[#00ff66]"
                          >
                            {t.openFixes}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setServerDraft(backendUrl);
                              setServerError('');
                              setServerModalOpen(true);
                            }}
                            className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-4 py-2 text-xs font-medium text-[#86efac] transition-colors hover:border-[#00ff66] hover:text-[#00ff66]"
                          >
                            {t.connectLocal}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={!isSocketConnected}
                            onClick={() => socketRef.current?.emit('request_new_qr', { force: true })}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-medium text-[#86efac] hover:border-[#00ff66] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            {t.refreshQr}
                          </button>
                          <button
                            type="button"
                            disabled={!isSocketConnected || !isWhatsAppReady}
                            onClick={() =>
                              openConfirm(
                                t.logoutTitle,
                                t.logoutDesc,
                                t.logout,
                                () => socketRef.current?.emit('logout_whatsapp'),
                              )
                            }
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-900/70 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            {t.logout}
                          </button>
                          <button
                            type="button"
                            disabled={!isSocketConnected}
                            onClick={() =>
                              openConfirm(
                                t.destroyTitle,
                                t.destroyDesc,
                                t.destroySession,
                                () => socketRef.current?.emit('destroy_session_and_clear_cache'),
                              )
                            }
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-500/50 bg-red-950/60 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-900/70 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            {t.destroySession}
                          </button>
                          <button
                            type="button"
                            disabled={!isSocketConnected}
                            onClick={() =>
                              openConfirm(
                                t.clearCacheTitle,
                                t.clearCacheDesc,
                                t.clearCacheBtn,
                                () => socketRef.current?.emit('clear_cache'),
                                false,
                              )
                            }
                            className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-medium text-[#86efac] hover:border-[#00ff66] disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {t.clearCache}
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {generalNotice && (
                <div className={`rounded-lg border px-4 py-3 text-xs ${noticeClasses(generalNotice.type)}`}>
                  {generalNotice.text}
                </div>
              )}

              {/* Semua Alat Dalam Satu Halaman (2 Kolom Desktop) */}
              <div className="grid grid-cols-1 gap-6 lg:gap-3.5 lg:grid-cols-12">
                {/* Kolom Kiri: Profil + Generator Lokal + Generator Internasional */}
                <div className="space-y-6 lg:col-span-5 min-w-0">
                  {/* Pencarian Info Profil WhatsApp — input & tombol Cari sepenuhnya reaktif + detail lengkap */}
                  <section className="matrix-panel w-full max-w-full lg:max-w-[calc(100%-2cm)] min-w-0 rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-bold text-[#00ff66]">{t.profileTitle}</h2>
                      <p className="mt-1 text-xs text-[#6ee7a0]/75">
                        {t.profileSubtitle}
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-stretch">
                      <input
                        type="text"
                        value={searchPhone}
                        onChange={(e) => setSearchPhone(sanitizePrefixInput(e.target.value, true))}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && isSocketConnected && isWhatsAppReady) {
                            e.preventDefault();
                            handleProfileSearch();
                          }
                        }}
                        placeholder="+6281234567890"
                        className="matrix-input min-w-0 w-full sm:flex-1 rounded-lg px-3 py-2 text-sm tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={!isSocketConnected || !isWhatsAppReady}
                        onClick={handleProfileSearch}
                        className="inline-flex w-full sm:w-auto shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Search className="h-3.5 w-3.5 shrink-0" />
                        {t.search}
                      </button>
                    </div>
                    {searchError && <p className="text-xs text-red-400">{searchError}</p>}
                    {searchNotice && (
                      <div className={`rounded-lg border px-3 py-2.5 text-xs ${noticeClasses(searchNotice.type)}`}>
                        {searchNotice.text}
                      </div>
                    )}
                    {profileResult && (
                      <div className="rounded-xl border border-[#1a522b] bg-[#040c06] p-4 space-y-3.5 min-w-0">
                        <div className="flex flex-wrap sm:flex-nowrap items-start gap-3.5 min-w-0">
                          {profileResult.profilePicUrl && !profilePicBroken ? (
                            <button
                              type="button"
                              onClick={() =>
                                openPhotoPreview(
                                  [
                                    {
                                      url: profileResult.profilePicUrl as string,
                                      label: profileResult.displayName
                                        ? `${profileResult.displayName} (+${profileResult.formattedNumber})`
                                        : `+${profileResult.formattedNumber}`,
                                      subtitle: profileResult.isRegistered
                                        ? t.registered
                                        : t.notRegistered,
                                      waLinkDigits: profileResult.formattedNumber || undefined,
                                    },
                                  ],
                                  0,
                                )
                              }
                              title={t.viewPhoto}
                              aria-label={`${t.viewPhoto} +${profileResult.formattedNumber}`}
                              className="group shrink-0 cursor-zoom-in rounded-full focus:outline-none focus:ring-2 focus:ring-[#00ff66]"
                            >
                              <img
                                src={profileResult.profilePicUrl}
                                alt="WhatsApp"
                                referrerPolicy="no-referrer"
                                onError={() => setProfilePicBroken(true)}
                                className="h-16 w-16 rounded-full border border-[#00ff66]/45 object-cover transition group-hover:scale-105 group-hover:border-[#00ff66]"
                              />
                            </button>
                          ) : (
                            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[#1d5b30] bg-[#0a1d0e] text-[10px] font-semibold text-[#6ee7a0]">
                              {t.noPhoto}
                            </div>
                          )}

                          <div className="min-w-0 flex-1 space-y-1.5">
                            {profileResult.displayName ? (
                              <p className="text-sm font-bold text-[#ecfdf5] break-words">
                                {profileResult.displayName}
                              </p>
                            ) : profileResult.isRegistered ? (
                              <p className="text-xs italic text-[#6ee7a0]/70 break-words">
                                {t.profileNameHidden}
                              </p>
                            ) : null}
                            <p className="text-xs font-semibold text-[#a7f3d0] tabular-nums break-all">
                              +{profileResult.formattedNumber}
                            </p>

                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10.5px] font-semibold ${
                                  profileResult.isRegistered
                                    ? 'border-[#00ff66]/45 bg-[#0d2814] text-[#00ff66]'
                                    : 'border-red-500/45 bg-red-950/50 text-red-300'
                                }`}
                              >
                                {profileResult.isRegistered ? t.registered : t.notRegistered}
                              </span>
                              {profileResult.isRegistered && (
                                <>
                                  <span className="inline-flex items-center rounded-md border border-[#1e5c31] bg-[#081a0c] px-2 py-0.5 text-[10.5px] font-medium text-[#86efac]">
                                    {profileResult.isEnterprise
                                      ? t.profileEnterprise
                                      : profileResult.isBusiness
                                        ? t.profileBusiness
                                        : t.profilePersonal}
                                  </span>
                                  {!profileResult.isBusiness && !profileResult.isEnterprise && (
                                    <span className="inline-flex items-center rounded-md border border-zinc-700 bg-zinc-900/60 px-2 py-0.5 text-[10.5px] font-medium text-zinc-400 line-through decoration-red-400/80">
                                      {t.profileBusiness}
                                    </span>
                                  )}
                                </>
                              )}
                              {profileResult.isMyContact && (
                                <span className="inline-flex items-center rounded-md border border-[#00a884]/50 bg-[#04231c] px-2 py-0.5 text-[10.5px] font-medium text-[#6ee7b7]">
                                  {t.profileInContacts}
                                </span>
                              )}
                              {profileResult.isBlocked && (
                                <span className="inline-flex items-center rounded-md border border-red-500/50 bg-red-950/50 px-2 py-0.5 text-[10.5px] font-medium text-red-300">
                                  {t.profileBlocked}
                                </span>
                              )}
                            </div>

                            {profileResult.formattedNumber && (
                              <a
                                href={`https://wa.me/${profileResult.formattedNumber}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-[#4ade80] hover:underline pt-0.5"
                              >
                                {t.openWaMe}
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        {profileResult.isRegistered && (
                          <div className="space-y-2.5 border-t border-[#164123] pt-3 text-xs">
                            {/* Info / Bio Status */}
                            <div className="rounded-lg border border-[#184a27] bg-[#061409] p-2.5 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-wide text-[#6ee7a0]/80">
                                <span>{t.profileAbout}</span>
                                {profileResult.aboutUpdatedAt && (
                                  <span className="normal-case font-normal tabular-nums text-[#86efac]/75">
                                    {t.profileAboutUpdated}: {formatReceiptDateTime(profileResult.aboutUpdatedAt, lang)}
                                  </span>
                                )}
                              </div>
                              <p className={`text-xs leading-relaxed break-words whitespace-pre-wrap ${profileResult.about ? 'text-[#ecfdf5] font-medium' : 'italic text-[#6ee7a0]/65'}`}>
                                {profileResult.about || t.profileAboutEmpty}
                              </p>
                            </div>

                            {/* Metadata Nama & Akun */}
                            <dl className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-[11px]">
                              {profileResult.pushname && (
                                <div className="rounded-lg border border-[#143d20] bg-[#061409] px-2.5 py-1.5 min-w-0">
                                  <dt className="text-[10px] text-[#6ee7a0]/75">{t.profilePushname}</dt>
                                  <dd className="font-semibold text-[#ecfdf5] break-words">{profileResult.pushname}</dd>
                                </div>
                              )}
                              {profileResult.savedName && (
                                <div className="rounded-lg border border-[#143d20] bg-[#061409] px-2.5 py-1.5 min-w-0">
                                  <dt className="text-[10px] text-[#6ee7a0]/75">{t.profileSavedName}</dt>
                                  <dd className="font-semibold text-[#ecfdf5] break-words">{profileResult.savedName}</dd>
                                </div>
                              )}
                              {profileResult.verifiedName && (
                                <div className="rounded-lg border border-[#143d20] bg-[#061409] px-2.5 py-1.5 min-w-0">
                                  <dt className="text-[10px] text-[#6ee7a0]/75">{t.profileVerifiedName}</dt>
                                  <dd className="font-semibold text-[#00ff66] break-words">{profileResult.verifiedName}</dd>
                                </div>
                              )}
                              {profileResult.commonGroupsCount !== null && (
                                <div className="rounded-lg border border-[#143d20] bg-[#061409] px-2.5 py-1.5 min-w-0">
                                  <dt className="text-[10px] text-[#6ee7a0]/75">{t.profileCommonGroups}</dt>
                                  <dd className="font-semibold text-[#ecfdf5] tabular-nums">{profileResult.commonGroupsCount}</dd>
                                </div>
                              )}
                              {profileResult.jid && (
                                <div className="rounded-lg border border-[#143d20] bg-[#061409] px-2.5 py-1.5 min-w-0 sm:col-span-2">
                                  <dt className="text-[10px] text-[#6ee7a0]/75">{t.profileJid}</dt>
                                  <dd className="font-mono text-[11px] text-[#a7f3d0] break-all">{profileResult.jid}</dd>
                                </div>
                              )}
                            </dl>

                            {/* Profil WhatsApp Business lengkap (Label, Deskripsi Kantor, Jam Buka) */}
                            {profileResult.businessProfile && (() => {
                              const bp = profileResult.businessProfile;
                              const labelItems =
                                bp.labels.length > 0
                                  ? bp.labels
                                  : bp.category
                                    ? bp.category.split(',').map((s) => s.trim()).filter(Boolean)
                                    : [];
                              const hoursInfo = bp.businessHours
                                ? getBusinessOpenState(bp.businessHours)
                                : null;
                              const dayNames = BIZ_DAY_NAMES[lang === 'en' ? 'en' : 'id'];
                              return (
                                <div className="rounded-lg border border-[#00a884]/40 bg-[#061409] p-3 space-y-2.5 text-[11px]">
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#143d20] pb-2">
                                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#00ff66]">
                                      <Briefcase className="h-3.5 w-3.5" />
                                      {profileResult.isEnterprise ? t.profileEnterprise : t.profileBusiness}
                                    </span>
                                    {hoursInfo && (
                                      <span
                                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                                          hoursInfo.is24h || hoursInfo.isOpenNow
                                            ? 'border-[#00ff66]/50 bg-[#0d2814] text-[#00ff66]'
                                            : hoursInfo.isAppointment
                                              ? 'border-sky-400/50 bg-sky-950/50 text-sky-300'
                                              : 'border-red-400/50 bg-red-950/50 text-red-300'
                                        }`}
                                      >
                                        <Clock className="h-3 w-3" />
                                        {hoursInfo.is24h
                                          ? t.profileBizOpen24h
                                          : hoursInfo.isAppointment
                                            ? t.profileBizAppointment
                                            : hoursInfo.isOpenNow
                                              ? `${t.profileBizOpenNow}${hoursInfo.todaySummary ? ` • ${hoursInfo.todaySummary}` : ''}`
                                              : t.profileBizClosedNow}
                                      </span>
                                    )}
                                  </div>

                                  {labelItems.length > 0 && (
                                    <div className="space-y-1">
                                      <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#6ee7a0]/75">
                                        <Tag className="h-3 w-3" />
                                        {t.profileBizLabels}
                                      </div>
                                      <div className="flex flex-wrap gap-1.5">
                                        {labelItems.map((lbl, li) => (
                                          <span
                                            key={`${lbl}-${li}`}
                                            className="inline-flex items-center rounded-md border border-[#00a884]/45 bg-[#04231c] px-2 py-0.5 text-[10.5px] font-semibold text-[#6ee7b7]"
                                          >
                                            {lbl}
                                          </span>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {bp.description && (
                                    <div className="space-y-0.5">
                                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[#6ee7a0]/75">
                                        {t.profileBizDesc}
                                      </span>
                                      <p className="text-[#d1fae5] leading-relaxed whitespace-pre-wrap break-words">
                                        {bp.description}
                                      </p>
                                    </div>
                                  )}

                                  {/* Jam Buka Kantor / Jadwal Mingguan */}
                                  <div className="space-y-1 rounded-md border border-[#143d20] bg-[#040c06] p-2">
                                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#6ee7a0]/80">
                                      <span className="inline-flex items-center gap-1">
                                        <Clock className="h-3 w-3" />
                                        {t.profileBizHours}
                                      </span>
                                      {bp.businessHours?.timezone && (
                                        <span className="normal-case font-normal text-[#86efac]/70">
                                          {bp.businessHours.timezone}
                                        </span>
                                      )}
                                    </div>
                                    {bp.businessHours ? (
                                      <div className="mt-1 grid grid-cols-1 gap-0.5 text-[10.5px] tabular-nums">
                                        {bp.businessHours.days.map((d) => {
                                          const isToday = hoursInfo?.todayKey === d.day;
                                          const hoursText =
                                            d.mode === 'open_24h'
                                              ? t.profileBizOpen24h
                                              : d.mode === 'appointment_only'
                                                ? t.profileBizAppointment
                                                : d.mode === 'specific_hours' && d.slots.length > 0
                                                  ? d.slots.map((s) => `${s.open} - ${s.close}`).join(', ')
                                                  : t.profileBizClosedDay;
                                          return (
                                            <div
                                              key={d.day}
                                              className={`flex items-center justify-between gap-2 rounded px-1.5 py-0.5 ${
                                                isToday ? 'bg-[#0d2814] font-bold text-[#00ff66]' : 'text-[#d1fae5]/85'
                                              }`}
                                            >
                                              <span>{dayNames[d.day]}</span>
                                              <span className={d.mode === 'closed' ? 'text-red-300/85' : ''}>
                                                {hoursText}
                                              </span>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    ) : (
                                      <p className="text-[10.5px] italic text-[#6ee7a0]/65">
                                        {t.profileBizHoursEmpty}
                                      </p>
                                    )}
                                  </div>

                                  {bp.address && (
                                    <div className="flex items-start gap-1.5">
                                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6ee7a0]/80" />
                                      <span className="text-[#d1fae5] break-words">{bp.address}</span>
                                    </div>
                                  )}
                                  {bp.email && (
                                    <div className="flex items-start gap-1.5">
                                      <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#6ee7a0]/80" />
                                      <span className="text-[#a7f3d0] break-all">{bp.email}</span>
                                    </div>
                                  )}
                                  {bp.websites.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <Globe className="h-3.5 w-3.5 shrink-0 text-[#6ee7a0]/80" />
                                      {bp.websites.map((rawSite, wIdx) => {
                                        const normalizedSite = /^https?:\/\//i.test(rawSite) ? rawSite : `https://${rawSite}`;
                                        const safeSite = getSafeExternalUrl(normalizedSite);
                                        return safeSite ? (
                                          <a
                                            key={`${rawSite}-${wIdx}`}
                                            href={safeSite}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-[#00ff66] hover:underline break-all"
                                          >
                                            {rawSite}
                                          </a>
                                        ) : (
                                          <span key={`${rawSite}-${wIdx}`} className="text-[#a7f3d0] break-all">
                                            {rawSite}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* Generator Nomor Lokal (Indonesia) — dilebarkan 1 cm & fleksibel sejajar di tablet */}
                  <section className="matrix-panel w-full max-w-full lg:max-w-[calc(100%-2cm)] min-w-0 rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-bold text-[#00ff66]">{t.localGenTitle}</h2>
                      <p className="mt-1 text-xs text-[#6ee7a0]/75">
                        {t.localGenSubtitle}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label htmlFor="local-prefix" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.prefixLabel}
                        </label>
                        <input
                          id="local-prefix"
                          type="text"
                          maxLength={6}
                          value={localPrefix}
                          onChange={(e) => setLocalPrefix(sanitizePrefixInput(e.target.value, true))}
                          placeholder="+6281"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="local-hlr" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.hlrLabel}
                        </label>
                        <input
                          id="local-hlr"
                          type="text"
                          maxLength={2}
                          inputMode="numeric"
                          value={hlrCode}
                          onChange={(e) => setHlrCode(sanitizePrefixInput(e.target.value, false))}
                          placeholder="23"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="local-start" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.startFrom}
                        </label>
                        <input
                          id="local-start"
                          type="text"
                          inputMode="numeric"
                          value={localStart}
                          onChange={(e) => setLocalStart(sanitizePrefixInput(e.target.value, false))}
                          placeholder="1000000"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="local-end" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.endAt}
                        </label>
                        <input
                          id="local-end"
                          type="text"
                          inputMode="numeric"
                          value={localEnd}
                          onChange={(e) => setLocalEnd(sanitizePrefixInput(e.target.value, false))}
                          placeholder="1000050"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6ee7a0]/80">
                      <span>{t.prefixPreview}: {localPrefix || '—'}{hlrCode || '—'}</span>
                      {highlightedProvinceName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{t.hlrEstimate}: {highlightedProvinceName} ({t.simulation})</span>
                        </>
                      )}
                    </div>

                    {localNotice && (
                      <div className={`rounded-lg border px-3 py-2 text-xs ${noticeClasses(localNotice.type)}`}>
                        {localNotice.text}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleGenerateLocal}
                        className="flex-1 whitespace-nowrap rounded-lg bg-[#00ff66] px-3.5 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85]"
                      >
                        {t.generate}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!localOutput.trim()) {
                            setLocalNotice({ type: 'info', text: t.noNumbersToDownload });
                            return;
                          }
                          downloadTextFile('nomor_telepon_lokal.txt', localOutput);
                        }}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        .txt
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText('local-out', localOutput, (m) => setLocalNotice({ type: 'error', text: m }))}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                      >
                        {copiedKey === 'local-out' ? <Check className="h-3.5 w-3.5 text-[#00ff66]" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedKey === 'local-out' ? t.copied : t.copy}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLocalOutput('');
                          setLocalCount(0);
                          setLocalNotice(null);
                        }}
                        className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                      >
                        {t.clear}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#86efac] tabular-nums">
                          {t.output} {localCount > 0 ? `(${localCount.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID')})` : ''}
                        </span>
                        {localOutput.trim() && (
                          <button
                            type="button"
                            onClick={() => sendToInstantChecker(localOutput)}
                            className="inline-flex items-center gap-1 font-semibold text-[#00ff66] hover:underline"
                          >
                            {t.sendToChecker}
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={5}
                        readOnly
                        value={localOutput}
                        placeholder={t.localOutputPlaceholder}
                        className="matrix-input w-full resize-y rounded-lg p-3 text-xs leading-relaxed tabular-nums"
                      />
                    </div>

                    <div className="space-y-2 border-t border-[#143d20] pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#86efac]">{t.hlrMapTitle}</span>
                        <input
                          type="text"
                          value={provinceQuery}
                          onChange={(e) => setProvinceQuery(e.target.value)}
                          placeholder={t.searchProvince}
                          className="matrix-input w-36 rounded px-2 py-1 text-[11px]"
                        />
                      </div>
                      <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3 lg:grid-cols-2">
                        {filteredProvinces.map((province) => {
                          const active = province.id === highlightedProvinceId;
                          return (
                            <div
                              key={province.id}
                              className={`truncate rounded border px-2 py-1 text-center text-[11px] transition-colors ${
                                active
                                  ? 'border-[#00ff66] bg-[#00ff66] font-bold text-[#031207]'
                                  : 'border-[#164123] bg-[#051007] text-[#6ee7a0]/80'
                              }`}
                            >
                              {province.name}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </section>

                  {/* Generator Nomor Internasional — dilebarkan 1 cm & fleksibel sejajar di tablet */}
                  <section className="matrix-panel w-full max-w-full lg:max-w-[calc(100%-2cm)] min-w-0 rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-bold text-[#00ff66]">{t.intGenTitle}</h2>
                      <p className="mt-1 text-xs text-[#6ee7a0]/75">
                        {t.intGenSubtitle}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label htmlFor="int-code" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.countryCode}
                        </label>
                        <input
                          id="int-code"
                          type="text"
                          inputMode="numeric"
                          value={countryCode}
                          onChange={(e) => setCountryCode(sanitizePrefixInput(e.target.value, false))}
                          placeholder="62"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="int-start" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.startFrom}
                        </label>
                        <input
                          id="int-start"
                          type="text"
                          inputMode="numeric"
                          value={intStart}
                          onChange={(e) => setIntStart(sanitizePrefixInput(e.target.value, false))}
                          placeholder="8120000000"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="int-end" className="mb-1 block text-[11px] font-medium text-[#86efac]">
                          {t.endAt}
                        </label>
                        <input
                          id="int-end"
                          type="text"
                          inputMode="numeric"
                          value={intEnd}
                          onChange={(e) => setIntEnd(sanitizePrefixInput(e.target.value, false))}
                          placeholder="8120000050"
                          className="matrix-input w-full rounded-lg px-3 py-2 text-xs tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="text-[11px] text-[#6ee7a0]/80">
                      {t.country}: {matchedCountry ? `${matchedCountry.name} (+${matchedCountry.code})` : countryCode ? `+${countryCode} (${t.other})` : '—'}
                    </div>

                    {intNotice && (
                      <div className={`rounded-lg border px-3 py-2 text-xs ${noticeClasses(intNotice.type)}`}>
                        {intNotice.text}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleGenerateInt}
                        className="flex-1 whitespace-nowrap rounded-lg bg-[#00ff66] px-3.5 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85]"
                      >
                        {t.generate}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!intOutput.trim()) {
                            setIntNotice({ type: 'info', text: t.noNumbersToDownload });
                            return;
                          }
                          downloadTextFile('nomor_telepon_internasional.txt', intOutput);
                        }}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        .txt
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText('int-out', intOutput, (m) => setIntNotice({ type: 'error', text: m }))}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                      >
                        {copiedKey === 'int-out' ? <Check className="h-3.5 w-3.5 text-[#00ff66]" /> : <Copy className="h-3.5 w-3.5" />}
                        {copiedKey === 'int-out' ? t.copied : t.copy}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIntOutput('');
                          setIntCount(0);
                          setIntNotice(null);
                        }}
                        className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                      >
                        {t.clear}
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#86efac] tabular-nums">
                          {t.output} {intCount > 0 ? `(${intCount.toLocaleString(lang === 'en' ? 'en-US' : 'id-ID')})` : ''}
                        </span>
                        {intOutput.trim() && (
                          <button
                            type="button"
                            onClick={() => sendToInstantChecker(intOutput)}
                            className="inline-flex items-center gap-1 font-semibold text-[#00ff66] hover:underline"
                          >
                            {t.sendToChecker}
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={5}
                        readOnly
                        value={intOutput}
                        placeholder={t.intOutputPlaceholder}
                        className="matrix-input w-full resize-y rounded-lg p-3 text-xs leading-relaxed tabular-nums"
                      />
                    </div>

                    <div className="space-y-2 border-t border-[#143d20] pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[#86efac]">{t.countryMapTitle}</span>
                        <input
                          type="text"
                          value={countryQuery}
                          onChange={(e) => setCountryQuery(e.target.value)}
                          placeholder={t.searchCountry}
                          className="matrix-input w-36 rounded px-2 py-1 text-[11px]"
                        />
                      </div>
                      <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                        {filteredCountries.map((country) => {
                          const active = country.code === countryCode && country.code !== '00';
                          return (
                            <button
                              key={country.id}
                              type="button"
                              onClick={() => {
                                if (country.code !== '00') setCountryCode(country.code);
                              }}
                              className={`flex items-center justify-between rounded border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                                active
                                  ? 'border-[#00ff66] bg-[#00ff66] font-bold text-[#031207]'
                                  : 'border-[#164123] bg-[#051007] text-[#6ee7a0]/85 hover:border-[#00ff66]/60'
                              }`}
                            >
                              <span className="truncate">{country.name}</span>
                              <span className="ml-2 shrink-0 tabular-nums">+{country.code}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </section>
                </div>

                {/* Kolom Kanan: Pemeriksa Instan + Pemeriksa File Massal (.txt) — dempet ke kiri di PC */}
                <div className="space-y-6 lg:col-span-7 lg:-ml-[2cm] lg:w-[calc(100%+2cm)] min-w-0">
                  {/* Pemeriksa Nomor Instan */}
                  <section ref={instantSectionRef} className="matrix-panel rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-bold text-[#00ff66]">{t.instantTitle}</h2>
                      <p className="mt-1 text-xs text-[#6ee7a0]/75">
                        {t.instantSubtitle}
                      </p>
                    </div>

                    <textarea
                      rows={5}
                      value={instantInput}
                      onChange={(e) => setInstantInput(e.target.value)}
                      placeholder={'+6281234567890\n08765432100\n00628111222333'}
                      className="matrix-input w-full resize-y rounded-lg p-3.5 text-xs leading-relaxed tabular-nums"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canStartScan}
                        onClick={handleStartInstantScan}
                        className="whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {t.checkOnWa}
                      </button>
                      <button
                        type="button"
                        onClick={handleFormatPreview}
                        className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-4 py-2 text-xs font-medium text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]"
                      >
                        {t.formatValidate}
                      </button>
                      <button
                        type="button"
                        disabled={!(isScanActive && activeScanType === 'instant') || isScanningPaused || isScanFailoverWaiting}
                        onClick={() => socketRef.current?.emit('pause_scan')}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-2 text-xs font-medium text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        {t.pause}
                      </button>
                      <button
                        type="button"
                        disabled={!(isScanActive && activeScanType === 'instant') || !(isScanningPaused || isScanFailoverWaiting)}
                        onClick={() => socketRef.current?.emit('resume_scan')}
                        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${
                          isScanActive && activeScanType === 'instant' && isScanFailoverWaiting
                            ? 'bg-[#00ff66] font-bold text-[#031207] hover:bg-[#34ff85] shadow-[0_0_12px_rgba(0,255,102,0.35)]'
                            : 'border border-[#00ff66]/50 bg-[#052611] font-medium text-[#86efac]'
                        }`}
                      >
                        <Play className="h-3.5 w-3.5" />
                        {t.continueBtn}
                      </button>
                      <button
                        type="button"
                        disabled={!(isScanActive && activeScanType === 'instant')}
                        onClick={() => socketRef.current?.emit('cancel_scan')}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-red-500/50 bg-red-950/60 px-3 py-2 text-xs font-medium text-red-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Square className="h-3.5 w-3.5" />
                        {t.stop}
                      </button>
                    </div>

                    {((isScanActive && activeScanType === 'instant') || instantScanProgressText) && (
                      <div className="space-y-2 rounded-lg border border-[#184a27] bg-[#040c06] p-3.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-[#86efac] tabular-nums">
                            {translateServerStatus(instantScanProgressText, lang)}
                          </span>
                          <span className="shrink-0 font-bold text-[#00ff66] tabular-nums">
                            {instantScanTotal > 0 ? `${instantScanProcessed}/${instantScanTotal} · ` : ''}
                            {Math.round(instantScanPct)}%
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0d2814]">
                          <div
                            className={`h-2.5 rounded-full bg-[#00ff66] transition-all duration-300 ${
                              isScanActive && activeScanType === 'instant' && !isScanningPaused && !isScanFailoverWaiting
                                ? 'progress-bar-animated'
                                : ''
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, instantScanPct))}%` }}
                          />
                        </div>
                        {isScanActive && activeScanType === 'instant' && isScanFailoverWaiting && (
                          <div className="rounded-md border border-amber-500/50 bg-amber-950/50 px-3 py-2 text-[11px] text-amber-200">
                            {lang === 'en'
                              ? 'Active session disconnected. Click Continue to switch to Sesi 2 / ready backup session, or click Stop.'
                              : 'Sesi aktif terputus. Tekan Lanjutkan untuk beralih ke Sesi 2 / sesi cadangan yang siap, atau tekan Berhenti.'}
                          </div>
                        )}
                      </div>
                    )}

                    {instantNotice && (
                      <div className={`rounded-lg border px-3 py-2.5 text-xs ${noticeClasses(instantNotice.type)}`}>
                        {instantNotice.text}
                      </div>
                    )}

                    {formattedPreview.length > 0 && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold text-[#86efac]">
                          {t.formatResultTitle} ({formattedPreview.length})
                        </h3>
                        <div className="max-h-56 overflow-auto rounded-lg border border-[#184a27] bg-[#040c06]">
                          <table className="w-full text-xs">
                            <thead className="sticky top-0 border-b border-[#184a27] bg-[#091a0d]">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold text-[#86efac]">{t.colOriginal}</th>
                                <th className="px-3 py-2 text-left font-semibold text-[#86efac]">E.164</th>
                                <th className="px-3 py-2 text-left font-semibold text-[#86efac]">{t.colValidation}</th>
                                <th className="px-3 py-2 text-left font-semibold text-[#86efac]">{t.colLink}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#103019]">
                              {formattedPreview.map((item, idx) => (
                                <tr key={`${item.original}-${idx}`} className="hover:bg-[#0b2010]">
                                  <td className="px-3 py-2 text-[#a7f3d0] tabular-nums">{item.original}</td>
                                  <td className="px-3 py-2 text-[#ecfdf5] tabular-nums">{item.formatted || '—'}</td>
                                  <td className={`px-3 py-2 font-semibold ${item.valid ? 'text-[#00ff66]' : 'text-red-400'}`}>
                                    {item.valid ? t.valid : t.invalid}
                                  </td>
                                  <td className="px-3 py-2">
                                    {item.waLink ? (
                                      <a
                                        href={item.waLink}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-[#00ff66] hover:underline"
                                      >
                                        wa.me
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    ) : (
                                      <span className="text-[#4f7f5f]">—</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-[#00ff66]">
                            {t.foundWithPhoto} ({instantFoundWithPhoto.length})
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyText('inst-fp', instantFoundWithPhoto.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                            >
                              {copiedKey === 'inst-fp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'inst-fp' ? t.copied : t.copy}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                instantFoundWithPhoto.length > 0 &&
                                downloadTextFile('wa_ditemukan_dengan_foto_instan.txt', instantFoundWithPhoto.join('\n'))
                              }
                              className="inline-flex items-center gap-1 text-[#00ff66] hover:underline"
                            >
                              <Download className="h-3 w-3" />
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={instantFoundWithPhoto.join('\n')}
                          placeholder={t.registeredWithPhotoPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-[#53bdeb]">
                            {t.foundWithoutPhoto} ({instantFoundWithoutPhoto.length})
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyText('inst-fnp', instantFoundWithoutPhoto.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                            >
                              {copiedKey === 'inst-fnp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'inst-fnp' ? t.copied : t.copy}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                instantFoundWithoutPhoto.length > 0 &&
                                downloadTextFile('wa_ditemukan_tanpa_foto_instan.txt', instantFoundWithoutPhoto.join('\n'))
                              }
                              className="inline-flex items-center gap-1 text-[#53bdeb] hover:underline"
                            >
                              <Download className="h-3 w-3" />
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={instantFoundWithoutPhoto.join('\n')}
                          placeholder={t.registeredWithoutPhotoPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border border-red-500/25 bg-[#050b07] p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold text-red-400">
                          {t.notFound} ({instantNotFound.length})
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyText('inst-nf', instantNotFound.join('\n'))}
                            className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                          >
                            {copiedKey === 'inst-nf' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedKey === 'inst-nf' ? t.copied : t.copy}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              instantNotFound.length > 0 &&
                              downloadTextFile('wa_tidak_ditemukan_instan.txt', instantNotFound.join('\n'))
                            }
                            className="inline-flex items-center gap-1 text-[#86efac] hover:underline"
                          >
                            <Download className="h-3 w-3" />
                            {t.download}
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={4}
                        readOnly
                        value={instantNotFound.join('\n')}
                        placeholder={t.notRegisteredPlaceholder}
                        className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                      />
                    </div>

                    {instantRows.length > 0 && renderRowsTable(instantRows)}
                  </section>

                  {/* Pemeriksa File Massal (.txt) */}
                  <section className="matrix-panel rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-bold text-[#00ff66]">{t.massTitle}</h2>
                      <p className="mt-1 text-xs text-[#6ee7a0]/75">
                        {t.massSubtitle}
                      </p>
                    </div>

                    <form onSubmit={handleMassSubmit} className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                      <label className="flex flex-1 cursor-pointer items-center gap-2.5 rounded-lg border border-[#1d5b30] bg-[#040c06] px-3.5 py-2.5 text-xs text-[#86efac] hover:border-[#00ff66]">
                        <Upload className="h-4 w-4 shrink-0 text-[#00ff66]" />
                        <span className="truncate">
                          {selectedFile ? selectedFile.name : t.pickTxtFile}
                        </span>
                        <input
                          type="file"
                          accept=".txt,text/plain"
                          className="sr-only"
                          onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={!canStartScan}
                        className="whitespace-nowrap rounded-lg bg-[#00ff66] px-5 py-2.5 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {t.checkFile}
                      </button>
                    </form>

                    {uploadPct !== null && (
                      <div className="space-y-1">
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#0d2814]">
                          <div className="h-2 bg-[#00ff66] transition-all" style={{ width: `${uploadPct}%` }} />
                        </div>
                        <p className="text-[11px] text-[#86efac] tabular-nums">{t.uploading}: {uploadPct.toFixed(0)}%</p>
                      </div>
                    )}

                    {((isScanActive && activeScanType === 'mass') || scanProgressText) && (
                      <div className="space-y-3 rounded-lg border border-[#184a27] bg-[#040c06] p-4">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-medium text-[#86efac] tabular-nums">
                            {translateServerStatus(scanProgressText, lang)}
                          </span>
                          <span className="shrink-0 font-bold text-[#00ff66] tabular-nums">
                            {massScanTotal > 0 ? `${massScanProcessed}/${massScanTotal} · ` : ''}
                            {Math.round(scanPct)}%
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0d2814]">
                          <div
                            className={`h-2.5 rounded-full bg-[#00ff66] transition-all duration-300 ${
                              isScanActive && activeScanType === 'mass' && !isScanningPaused && !isScanFailoverWaiting
                                ? 'progress-bar-animated'
                                : ''
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, scanPct))}%` }}
                          />
                        </div>
                        {isScanActive && activeScanType === 'mass' && isScanFailoverWaiting && (
                          <div className="rounded-md border border-amber-500/50 bg-amber-950/50 px-3 py-2 text-[11px] text-amber-200">
                            {lang === 'en'
                              ? 'Active session disconnected. Click Continue to switch to Sesi 2 / ready backup session, or click Stop.'
                              : 'Sesi aktif terputus. Tekan Lanjutkan untuk beralih ke Sesi 2 / sesi cadangan yang siap, atau tekan Berhenti.'}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={!(isScanActive && activeScanType === 'mass') || isScanningPaused || isScanFailoverWaiting}
                            onClick={() => socketRef.current?.emit('pause_scan')}
                            className="whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {t.pause}
                          </button>
                          <button
                            type="button"
                            disabled={!(isScanActive && activeScanType === 'mass') || !(isScanningPaused || isScanFailoverWaiting)}
                            onClick={() => socketRef.current?.emit('resume_scan')}
                            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 ${
                              isScanActive && activeScanType === 'mass' && isScanFailoverWaiting
                                ? 'bg-[#00ff66] font-bold text-[#031207] hover:bg-[#34ff85] shadow-[0_0_12px_rgba(0,255,102,0.35)]'
                                : 'border border-[#00ff66]/50 bg-[#052611] font-medium text-[#86efac]'
                            }`}
                          >
                            {t.continueBtn}
                          </button>
                          <button
                            type="button"
                            disabled={!(isScanActive && activeScanType === 'mass')}
                            onClick={() => socketRef.current?.emit('cancel_scan')}
                            className="whitespace-nowrap rounded-lg border border-red-500/50 bg-red-950/60 px-3 py-1.5 text-xs font-medium text-red-200 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {t.stop}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-[#00ff66]">
                            {t.foundWithPhoto} ({massFoundWithPhoto.length})
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyText('mass-fp', massFoundWithPhoto.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                            >
                              {copiedKey === 'mass-fp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'mass-fp' ? t.copied : t.copy}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                massFoundWithPhoto.length > 0 &&
                                downloadTextFile('wa_ditemukan_dengan_foto_massal.txt', massFoundWithPhoto.join('\n'))
                              }
                              className="text-[#00ff66] hover:underline"
                            >
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={massFoundWithPhoto.join('\n')}
                          placeholder={t.registeredWithPhotoPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate font-semibold text-[#53bdeb]">
                            {t.foundWithoutPhoto} ({massFoundWithoutPhoto.length})
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyText('mass-fnp', massFoundWithoutPhoto.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                            >
                              {copiedKey === 'mass-fnp' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'mass-fnp' ? t.copied : t.copy}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                massFoundWithoutPhoto.length > 0 &&
                                downloadTextFile('wa_ditemukan_tanpa_foto_massal.txt', massFoundWithoutPhoto.join('\n'))
                              }
                              className="text-[#53bdeb] hover:underline"
                            >
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={massFoundWithoutPhoto.join('\n')}
                          placeholder={t.registeredWithoutPhotoPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="rounded-lg border border-red-500/25 bg-[#050b07] p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="truncate font-semibold text-red-400">
                          {t.notFound} ({massNotFound.length})
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => copyText('mass-nf', massNotFound.join('\n'))}
                            className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                          >
                            {copiedKey === 'mass-nf' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            {copiedKey === 'mass-nf' ? t.copied : t.copy}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              massNotFound.length > 0 &&
                              downloadTextFile('wa_tidak_ditemukan_massal.txt', massNotFound.join('\n'))
                            }
                            className="text-[#86efac] hover:underline"
                          >
                            {t.download}
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={4}
                        readOnly
                        value={massNotFound.join('\n')}
                        placeholder={t.notRegisteredPlaceholder}
                        className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                      />
                    </div>

                    {massRows.length > 0 && renderRowsTable(massRows)}
                  </section>
                </div>
              </div>
            </div>
          ) : activePage === 'send' ? (
            /* Tab Kirim Pesan Berurutan (Maks. 10 Nomor) */
            <div className="space-y-4 sm:space-y-5">
              {/* Bar Pilih Sesi WhatsApp (Kirim Pesan) */}
              {renderSessionSelectorBar('send-session-select')}
              <section className="matrix-panel rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-[#00ff66]">{t.sendTitle}</h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#6ee7a0]/80">
                      {t.sendSubtitle}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        connectionTone === 'ready'
                          ? 'bg-[#00ff66]'
                          : connectionTone === 'pending'
                            ? 'bg-amber-400'
                            : 'bg-red-500'
                      }`}
                    />
                    <span className="font-semibold text-[#ecfdf5] whitespace-nowrap">{translateServerStatus(connectionLabel, lang)}</span>
                  </div>
                </div>

                {engineAvailable === false && (
                  <div className="flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-950/40 p-4 text-xs text-amber-200 sm:flex-row sm:items-center sm:justify-between">
                    <p className="leading-relaxed">
                      {t.sendEngineNote}
                    </p>
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setActivePage('fixes')}
                        className="whitespace-nowrap rounded-lg bg-[#00ff66] px-3 py-1.5 text-xs font-bold text-[#031207] hover:bg-[#34ff85]"
                      >
                        {t.navFixes}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setServerDraft(backendUrl);
                          setServerError('');
                          setServerModalOpen(true);
                        }}
                        className="whitespace-nowrap rounded-lg border border-amber-400/50 bg-[#081a0c] px-3 py-1.5 text-xs font-medium text-amber-200 hover:border-[#00ff66] hover:text-[#00ff66]"
                      >
                        {t.serverUrl}
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 border-b border-[#184a27] pb-3">
                  {([
                    { id: 'send', label: lang === 'en' ? 'Send Message' : 'Kirim Pesan', icon: Send },
                    { id: 'add_group', label: lang === 'en' ? 'Add to Existing Group' : 'Tambah ke Grup', icon: Users },
                    { id: 'create_group', label: lang === 'en' ? 'Create New Group' : 'Buat Grup Baru', icon: UserPlus },
                  ] as const).map((tab) => {
                    const Icon = tab.icon;
                    const active = wizardMode === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setWizardMode(tab.id);
                          setWizardGroupResult(null);
                          if (tab.id === 'add_group' && isSocketConnected && isWhatsAppReady) {
                            setWizardGroupsLoading(true);
                            setWizardGroupsError('');
                            socketRef.current?.emit('wizard_get_groups');
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#00ff66] text-[#031207]'
                            : 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label htmlFor="bulk-send-numbers" className="font-semibold text-[#86efac]">
                        {t.sendNumbersLabel}
                      </label>
                      <span
                        className={`font-semibold tabular-nums ${
                          isSendCountExceeded ? 'text-red-400' : sendCount > 0 ? 'text-[#00ff66]' : 'text-[#6ee7a0]/70'
                        }`}
                      >
                        {sendCount} / 10
                      </span>
                    </div>
                    <textarea
                      id="bulk-send-numbers"
                      rows={10}
                      value={sendNumbersInput}
                      disabled={isSending || wizardGroupBusy}
                      onChange={(e) => setSendNumbersInput(e.target.value)}
                      placeholder={t.sendNumbersPlaceholder}
                      className={`matrix-input w-full resize-y rounded-lg p-3.5 text-xs leading-relaxed tabular-nums disabled:opacity-60 ${
                        isSendCountExceeded ? '!border-red-500' : ''
                      }`}
                    />
                    {isSendCountExceeded ? (
                      <p className="text-[11px] text-red-400">
                        {t.sendExceeded(sendCount - 10)}
                      </p>
                    ) : (
                      <p className="text-[11px] text-[#6ee7a0]/70">
                        {t.sendFormatNote}
                      </p>
                    )}
                  </div>

                  {wizardMode === 'send' ? (
                    <div className="flex flex-col space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <label htmlFor="bulk-send-message" className="font-semibold text-[#86efac]">
                          {t.sendMessageLabel}
                        </label>
                        <span className="text-[#6ee7a0]/70 tabular-nums">
                          {t.sendChars(sendMessageText.length)}
                        </span>
                      </div>
                      <textarea
                        id="bulk-send-message"
                        rows={10}
                        value={sendMessageText}
                        disabled={isSending}
                        onChange={(e) => setSendMessageText(e.target.value)}
                        placeholder={t.sendMessagePlaceholder}
                        className="matrix-input w-full flex-1 resize-y rounded-lg p-3.5 text-xs leading-relaxed disabled:opacity-60"
                      />
                      <div className="rounded-lg border border-[#184a27] bg-[#040c06] p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="bulk-send-delay"
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#86efac]"
                          >
                            <Clock className="h-3.5 w-3.5 text-[#00ff66]" />
                            {t.sendDelayLabel}
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              id="bulk-send-delay"
                              type="number"
                              min={0}
                              max={300}
                              step={1}
                              disabled={isSending}
                              value={sendDelaySeconds}
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                if (Number.isNaN(parsed)) {
                                  setSendDelaySeconds(0);
                                } else {
                                  setSendDelaySeconds(Math.max(0, Math.min(300, parsed)));
                                }
                              }}
                              className="matrix-input w-20 rounded-md px-2.5 py-1 text-center text-xs font-bold text-[#00ff66] tabular-nums disabled:opacity-60"
                            />
                            <span className="text-[11px] font-medium text-[#6ee7a0]/80">{t.sendDelayUnit}</span>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[0, 3, 5, 10, 30].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              disabled={isSending}
                              onClick={() => setSendDelaySeconds(preset)}
                              className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors disabled:opacity-50 ${
                                sendDelaySeconds === preset
                                  ? 'border-[#00ff66] bg-[#00ff66] text-[#031207]'
                                  : 'border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                              }`}
                            >
                              {preset}{lang === 'en' ? 's' : 'd'}
                            </button>
                          ))}
                        </div>
                        <p className="text-[11px] text-[#6ee7a0]/75">
                          {t.sendDelayDynamicNote(sendDelaySeconds)}
                        </p>
                      </div>
                    </div>
                  ) : wizardMode === 'add_group' ? (
                    <div className="flex flex-col space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#86efac]">
                          {lang === 'en' ? 'Select Existing Group' : 'Pilih Grup yang Sudah Ada'}
                        </span>
                        <button
                          type="button"
                          disabled={wizardGroupsLoading || !isSocketConnected || !isWhatsAppReady}
                          onClick={() => {
                            setWizardGroupsLoading(true);
                            setWizardGroupsError('');
                            socketRef.current?.emit('wizard_get_groups', { force: true });
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-[#1e5c31] bg-[#081a0c] px-2.5 py-1 text-[11px] font-semibold text-[#86efac] hover:border-[#00ff66] disabled:opacity-40"
                        >
                          <RefreshCw className={`h-3 w-3 ${wizardGroupsLoading ? 'animate-spin' : ''}`} />
                          <span>{lang === 'en' ? 'Refresh' : 'Muat Ulang'}</span>
                        </button>
                      </div>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6ee7a0]/60" />
                        <input
                          type="text"
                          value={wizardGroupSearch}
                          onChange={(e) => setWizardGroupSearch(e.target.value)}
                          placeholder={lang === 'en' ? 'Search group name...' : 'Cari nama grup...'}
                          className="matrix-input w-full rounded-lg py-2 pl-9 pr-3 text-xs"
                        />
                      </div>
                      <div className="max-h-64 min-h-[180px] overflow-y-auto rounded-lg border border-[#184a27] bg-[#040c06] p-1.5 space-y-1">
                        {wizardGroupsLoading ? (
                          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#6ee7a0]/80">
                            <Loader2 className="h-4 w-4 animate-spin text-[#00ff66]" />
                            <span>{lang === 'en' ? 'Loading groups...' : 'Memuat daftar grup...'}</span>
                          </div>
                        ) : wizardGroupsError ? (
                          <p className="p-4 text-center text-xs text-red-400">{wizardGroupsError}</p>
                        ) : (() => {
                          const q = wizardGroupSearch.trim().toLowerCase();
                          const filtered = wizardGroups.filter((g) => !q || g.name.toLowerCase().includes(q));
                          if (filtered.length === 0) {
                            return (
                              <p className="p-6 text-center text-xs text-[#6ee7a0]/65">
                                {lang === 'en' ? 'No groups found on this session.' : 'Belum ada grup ditemukan pada sesi ini.'}
                              </p>
                            );
                          }
                          return filtered.map((g) => {
                            const selected = wizardSelectedGroupId === g.id;
                            return (
                              <button
                                key={g.id}
                                type="button"
                                onClick={() => setWizardSelectedGroupId(g.id)}
                                className={`flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs transition-colors ${
                                  selected
                                    ? 'bg-[#00ff66]/15 border border-[#00ff66]/70 text-[#ecfdf5]'
                                    : 'border border-transparent hover:bg-[#0b2010] text-[#a7f3d0]'
                                }`}
                              >
                                <span className="truncate font-medium">{g.name}</span>
                                <span className="shrink-0 text-[11px] text-[#6ee7a0]/75 tabular-nums">
                                  {g.participantCount} {lang === 'en' ? 'members' : 'anggota'}
                                </span>
                              </button>
                            );
                          });
                        })()}
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col justify-start space-y-3 rounded-lg border border-[#184a27] bg-[#040c06] p-4">
                      <div className="space-y-1.5">
                        <label htmlFor="wizard-new-group-title" className="text-xs font-semibold text-[#86efac]">
                          {lang === 'en' ? 'New Group Name' : 'Nama Grup Baru'}
                        </label>
                        <input
                          id="wizard-new-group-title"
                          type="text"
                          maxLength={100}
                          disabled={wizardGroupBusy}
                          value={wizardNewGroupTitle}
                          onChange={(e) => setWizardNewGroupTitle(e.target.value)}
                          placeholder={lang === 'en' ? 'Example: Customer VIP Batch 1' : 'Contoh: Pelanggan VIP Batch 1'}
                          className="matrix-input w-full rounded-lg px-3.5 py-2.5 text-xs disabled:opacity-60"
                        />
                      </div>
                      <p className="text-[11px] leading-relaxed text-[#6ee7a0]/75">
                        {lang === 'en'
                          ? 'Up to 10 numbers from the list on the left (one per line) will be added automatically when the group is created.'
                          : 'Maksimal 10 nomor dari daftar di sebelah kiri (satu per baris) akan langsung ditambahkan saat grup baru dibuat.'}
                      </p>
                    </div>
                  )}
                </div>

                {wizardMode === 'send' ? (
                  <>
                    {sendNotice && (
                      <div className={`rounded-lg border px-4 py-3 text-xs ${noticeClasses(sendNotice.type)}`}>
                        {sendNotice.text}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={
                          isSending ||
                          sendCount === 0 ||
                          isSendCountExceeded ||
                          !sendMessageText.trim() ||
                          !isSocketConnected ||
                          (engineAvailable !== false && !isWhatsAppReady)
                        }
                        onClick={handleStartBulkSend}
                        className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#00ff66] px-5 py-2.5 text-xs font-bold text-[#031207] transition-colors hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Send className="h-3.5 w-3.5" />
                        {sendCount > 0 && !isSendCountExceeded ? t.sendBtnCount(sendCount) : t.sendBtn}
                      </button>
                      <button
                        type="button"
                        disabled={!isSending}
                        onClick={handleCancelBulkSend}
                        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-red-500/50 bg-red-950/60 px-4 py-2.5 text-xs font-medium text-red-200 hover:bg-red-900/70 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Square className="h-3.5 w-3.5" />
                        {t.stop}
                      </button>
                      <button
                        type="button"
                        disabled={isSending}
                        onClick={() => {
                          setSendNumbersInput('');
                          setSendMessageText('');
                          setSendRows([]);
                          setSendTotal(0);
                          setSendDoneCount(0);
                          setSendNotice(null);
                        }}
                        className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-4 py-2.5 text-xs font-medium text-[#86efac] hover:border-[#00ff66] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {t.clear}
                      </button>
                    </div>

                    {(isSending || sendRows.length > 0) && (
                      <div className="space-y-3 border-t border-[#184a27] pt-5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#86efac]">
                            {t.sendProgressTitle}
                          </span>
                          <span className="text-[#00ff66] font-semibold tabular-nums">
                            {sendDoneCount} / {sendTotal} ({sendProgressPct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#0d2814]">
                          <div
                            className="h-2 bg-[#00ff66] transition-all duration-300"
                            style={{ width: `${sendProgressPct}%` }}
                          />
                        </div>

                        <div className="max-h-80 overflow-auto rounded-lg border border-[#184a27] bg-[#040c06]">
                          <table className="w-full text-xs">
                            <thead className="sticky top-0 border-b border-[#184a27] bg-[#091a0d]">
                              <tr>
                                <th className="w-12 px-3 py-2.5 text-left font-semibold text-[#86efac]">{t.colNo}</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-[#86efac]">{t.colTargetNumber}</th>
                                <th className="w-32 px-3 py-2.5 text-left font-semibold text-[#86efac]">{t.colStatus}</th>
                                <th className="px-3 py-2.5 text-left font-semibold text-[#86efac]">{t.colDetail}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#103019]">
                              {sendRows.map((row) => (
                                <tr key={`${row.index}-${row.originalNumber}`} className="hover:bg-[#0b2010]">
                                  <td className="px-3 py-2 text-[#6ee7a0]/70 tabular-nums">{row.index}</td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {row.formattedNumber ? (
                                      <a
                                        href={`https://wa.me/${row.formattedNumber}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-[#00ff66] hover:underline"
                                      >
                                        {row.originalNumber}
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    ) : (
                                      row.originalNumber
                                    )}
                                  </td>
                                  <td
                                    className={`px-3 py-2 font-semibold ${
                                      row.status === 'sent'
                                        ? 'text-[#00ff66]'
                                        : row.status === 'failed'
                                          ? 'text-red-400'
                                          : row.status === 'sending'
                                            ? 'text-amber-300'
                                            : row.status === 'waiting'
                                              ? 'text-sky-300'
                                              : 'text-[#6ee7a0]/70'
                                    }`}
                                  >
                                    {row.status === 'sent'
                                      ? t.sendSent
                                      : row.status === 'failed'
                                        ? t.sendFailed
                                        : row.status === 'sending'
                                          ? t.sendSending
                                          : row.status === 'waiting'
                                            ? typeof row.delayRemainingSec === 'number'
                                              ? t.sendWaitingSec(row.delayRemainingSec)
                                              : t.sendWaiting
                                            : t.sendPending}
                                  </td>
                                  <td className="px-3 py-2 text-[#a7f3d0]/80">{row.detail}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2.5">
                      {wizardMode === 'add_group' ? (
                        <button
                          type="button"
                          disabled={
                            wizardGroupBusy ||
                            !wizardSelectedGroupId ||
                            sendCount === 0 ||
                            isSendCountExceeded ||
                            !isSocketConnected ||
                            !isWhatsAppReady
                          }
                          onClick={() => {
                            const selectedGrp = wizardGroups.find((g) => g.id === wizardSelectedGroupId);
                            setWizardGroupBusy(true);
                            setWizardGroupProgress({ current: 0, total: sendCount });
                            setWizardGroupResult({ ok: true, mode: 'add', groupName: selectedGrp?.name, results: [] });
                            socketRef.current?.emit('wizard_add_to_group', {
                              groupId: wizardSelectedGroupId,
                              numbers: parsedSendNumbers,
                            });
                          }}
                          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#00ff66] px-5 py-2.5 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {wizardGroupBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />}
                          <span>{lang === 'en' ? 'Add to Group' : 'Tambahkan ke Grup'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={
                            wizardGroupBusy ||
                            !wizardNewGroupTitle.trim() ||
                            sendCount === 0 ||
                            isSendCountExceeded ||
                            !isSocketConnected ||
                            !isWhatsAppReady
                          }
                          onClick={() => {
                            setWizardGroupBusy(true);
                            setWizardGroupProgress({ current: 0, total: sendCount });
                            setWizardGroupResult({ ok: true, mode: 'create', groupName: wizardNewGroupTitle.trim(), results: [] });
                            socketRef.current?.emit('wizard_create_group_bulk', {
                              title: wizardNewGroupTitle.trim(),
                              numbers: parsedSendNumbers,
                            });
                          }}
                          className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-[#00ff66] px-5 py-2.5 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {wizardGroupBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                          <span>{lang === 'en' ? 'Create Group & Add Members' : 'Buat Grup & Tambah Anggota'}</span>
                        </button>
                      )}
                      {wizardGroupProgress && (
                        <span className="text-xs font-semibold text-[#00ff66] tabular-nums">
                          {lang === 'en' ? 'Processing' : 'Memproses'} {wizardGroupProgress.current} / {wizardGroupProgress.total}
                        </span>
                      )}
                    </div>

                    {wizardGroupResult?.error && (
                      <div className="rounded-lg border border-red-500/40 bg-red-950/40 px-4 py-3 text-xs text-red-200">
                        {wizardGroupResult.error}
                      </div>
                    )}

                    {wizardGroupResult && wizardGroupResult.results.length > 0 && (
                      <div className="space-y-2 border-t border-[#184a27] pt-4">
                        <div className="text-xs font-semibold text-[#86efac]">
                          {wizardGroupResult.mode === 'create'
                            ? `${lang === 'en' ? 'Group Results' : 'Hasil Buat Grup'}: ${wizardGroupResult.groupName || ''}`
                            : `${lang === 'en' ? 'Add Results' : 'Hasil Tambah ke Grup'}: ${wizardGroupResult.groupName || ''}`}
                        </div>
                        <div className="max-h-72 overflow-auto rounded-lg border border-[#184a27] bg-[#040c06]">
                          <table className="w-full text-xs">
                            <thead className="sticky top-0 border-b border-[#184a27] bg-[#091a0d]">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold text-[#86efac]">{lang === 'en' ? 'Number' : 'Nomor'}</th>
                                <th className="w-28 px-3 py-2 text-left font-semibold text-[#86efac]">Status</th>
                                <th className="px-3 py-2 text-left font-semibold text-[#86efac]">{lang === 'en' ? 'Detail' : 'Keterangan'}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#103019]">
                              {wizardGroupResult.results.map((r, rIdx) => (
                                <tr key={`${r.number}-${rIdx}`}>
                                  <td className="px-3 py-2 text-[#ecfdf5] tabular-nums">{r.number}</td>
                                  <td
                                    className={`px-3 py-2 font-semibold ${
                                      r.status === 'success'
                                        ? 'text-[#00ff66]'
                                        : r.status === 'exists'
                                          ? 'text-amber-300'
                                          : 'text-red-400'
                                    }`}
                                  >
                                    {r.status === 'success'
                                      ? lang === 'en'
                                        ? 'Success'
                                        : 'Berhasil'
                                      : r.status === 'exists'
                                        ? lang === 'en'
                                          ? 'Already in Group'
                                          : 'Sudah di Grup'
                                        : lang === 'en'
                                          ? 'Failed'
                                          : 'Gagal'}
                                  </td>
                                  <td className="px-3 py-2 text-[#a7f3d0]/80">{r.message}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          ) : activePage === 'inbox' ? (
            /* Halaman Pesan Masuk — Tampilan Autentik WhatsApp Web Dark Mode */
            <div className="space-y-2.5">
              {/* Bar Pilih Sesi WhatsApp (Pesan Masuk) */}
              {renderSessionSelectorBar('inbox-session-select')}

              <div
                className={`wa-web-shell relative flex flex-col overflow-hidden rounded-[18px] border border-white/10 shadow-2xl ${
                  inboxMaximized
                    ? 'macos-window-maximized'
                    : 'h-[calc(100vh-8.4rem)] min-h-[540px] lg:h-[calc(100vh-7.9rem)] lg:min-h-[600px]'
                }`}
              >
                {/* macOS Window Titlebar */}
                <div className="macos-titlebar flex h-[34px] shrink-0 items-center justify-between px-3.5 select-none">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setInboxMaximized(false)}
                      title={lang === 'en' ? 'Restore window size' : 'Kembalikan ukuran jendela'}
                      aria-label="Close maximize"
                      className="macos-traffic-btn h-3 w-3 rounded-full bg-[#ff5f57] shadow-inner transition hover:brightness-110"
                    />
                    <button
                      type="button"
                      onClick={() => setInboxMaximized(false)}
                      title={lang === 'en' ? 'Default size' : 'Ukuran normal'}
                      aria-label="Minimize window"
                      className="macos-traffic-btn h-3 w-3 rounded-full bg-[#febc2e] shadow-inner transition hover:brightness-110"
                    />
                    <button
                      type="button"
                      onClick={() => setInboxMaximized((prev) => !prev)}
                      title={
                        inboxMaximized
                          ? lang === 'en'
                            ? 'Exit fullscreen (Esc)'
                            : 'Keluar layar penuh (Esc)'
                          : lang === 'en'
                            ? 'Maximize WhatsApp client'
                            : 'Maksimalkan WhatsApp Web'
                      }
                      aria-label="Maximize window"
                      className="macos-traffic-btn h-3 w-3 rounded-full bg-[#28c840] shadow-inner transition hover:brightness-110"
                    />
                  </div>
                  <div className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium tracking-tight text-[#d1d7db]">
                    <span className="h-2 w-2 rounded-full bg-[#25d366]/90" />
                    <span className="truncate">
                      WhatsApp
                      {isWhatsAppReady && sessions.find((s) => s.id === activeSessionId)?.label
                        ? ` · ${sessions.find((s) => s.id === activeSessionId)?.label}`
                        : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInboxMaximized((prev) => !prev)}
                    title={
                      inboxMaximized
                        ? lang === 'en'
                          ? 'Exit fullscreen (Esc)'
                          : 'Keluar layar penuh (Esc)'
                        : lang === 'en'
                          ? 'Maximize'
                          : 'Maksimalkan'
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[#8696a0] transition hover:bg-white/10 hover:text-[#e9edef]"
                  >
                    {inboxMaximized ? (
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="4 14 10 14 10 20" />
                        <polyline points="20 10 14 10 14 4" />
                        <line x1="14" y1="10" x2="21" y2="3" />
                        <line x1="3" y1="21" x2="10" y2="14" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="15 3 21 3 21 9" />
                        <polyline points="9 21 3 21 3 15" />
                        <line x1="21" y1="3" x2="14" y2="10" />
                        <line x1="3" y1="21" x2="10" y2="14" />
                      </svg>
                    )}
                  </button>
                </div>
                {/* Full WhatsApp Web Loading / Auto-Repair Screen sampai daftar chat terbuka */}
                {isWhatsAppReady && (inboxLoadingChats || inboxRecovering) && (
                  <div className="absolute inset-0 z-30 flex flex-col items-center justify-center border-b-[6px] border-[#00a884] bg-[#111b21] px-6 text-center">
                    <div className="relative mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[#202c33] text-[#00a884] shadow-lg">
                      <MessageSquare className={`h-8 w-8 ${inboxRecovering ? 'animate-pulse' : ''}`} />
                      {inboxRecovering && (
                        <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#111b21] bg-amber-500 text-[#111b21]">
                          <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        </span>
                      )}
                    </div>
                    <h2 className="text-[19px] font-light tracking-tight text-[#e9edef]">
                      {inboxRecovering ? t.inboxRepairingTitle : t.inboxLoadingTitle}
                    </h2>
                    <p className="mt-2 max-w-sm text-[12.5px] leading-relaxed text-[#8696a0]">
                      {translateServerStatus(
                        inboxLoadProgress.message || (inboxRecovering ? t.inboxRepairingSubtitle : ''),
                        lang,
                      )}
                    </p>
                    <div className="mt-5 h-1 w-full max-w-xs overflow-hidden rounded-full bg-[#233138]">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          inboxRecovering ? 'progress-bar-animated bg-amber-400' : 'bg-[#00a884]'
                        }`}
                        style={{ width: `${Math.max(8, inboxLoadProgress.percent)}%` }}
                      />
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium tabular-nums">
                      <span className={inboxRecovering ? 'text-amber-300' : 'text-[#00a884]'}>
                        {Math.max(8, inboxLoadProgress.percent)}%
                        {inboxLoadProgress.total > 0
                          ? ` · ${inboxLoadProgress.current}/${inboxLoadProgress.total} ${t.inboxChatUnit}`
                          : ''}
                      </span>
                      {inboxRecovering && inboxRetryCount > 0 && (
                        <span className="rounded-full bg-[#202c33] px-2 py-0.5 text-[10.5px] text-[#aebac1]">
                          Percobaan ulang {inboxRetryCount}/8
                        </span>
                      )}
                    </div>
                    {inboxRecovering && (
                      <button
                        type="button"
                        onClick={handleRefreshInboxChats}
                        className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-[#00a884] px-4 py-1.5 text-[12px] font-semibold text-[#111b21] shadow transition hover:bg-[#06cf9c]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>{t.inboxRetryNowBtn}</span>
                      </button>
                    )}
                    <div className="mt-8 flex items-center gap-1.5 text-[11px] text-[#8696a0]/80">
                      <Shield className="h-3 w-3 text-[#00a884]/80" />
                      <span>{t.inboxE2eeFooter}</span>
                    </div>
                  </div>
                )}

                <div className="grid flex-1 min-h-0 grid-cols-1 overflow-hidden lg:grid-cols-[64px_380px_1fr]">
                  {/* Navigation Rail Vertikal Kiri 100% Ala WhatsApp Web Desktop */}
                  <nav
                    aria-label="Navigasi WhatsApp Web"
                    className="hidden lg:flex h-full flex-col items-center justify-between border-r border-[#222e35] bg-[#202c33] py-3"
                  >
                    <div className="flex flex-col items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowInboxFabPopover(false);
                          setInboxFilter('all');
                        }}
                        title={t.inboxChatHeading}
                        className={`relative flex h-10 w-10 items-center justify-center rounded-full transition ${
                          !showInboxFabPopover && inboxFilter !== 'stories' && inboxFilter !== 'calls'
                            ? 'bg-[#374248] text-[#e9edef]'
                            : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                        }`}
                      >
                        <MessageSquare className="h-[20px] w-[20px]" />
                        {totalUnreadInbox > 0 && (
                          <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#00a884] px-1 text-[10px] font-bold text-[#111b21] tabular-nums">
                            {totalUnreadInbox > 99 ? '99+' : totalUnreadInbox}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowInboxFabPopover(false);
                          setInboxFilter('stories');
                          if (isSocketConnected && isWhatsAppReady && socketRef.current) {
                            if (inboxStories.length === 0) setInboxLoadingStories(true);
                            socketRef.current.emit('inbox_get_stories', { force: inboxStories.length === 0 });
                          }
                        }}
                        title={t.inboxStoriesTitle}
                        className={`relative flex h-10 w-10 items-center justify-center rounded-full transition ${
                          !showInboxFabPopover && inboxFilter === 'stories'
                            ? 'bg-[#374248] text-[#00a884]'
                            : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                        }`}
                      >
                        <svg viewBox="0 0 24 24" className="h-[21px] w-[21px]" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M12 3a9 9 0 0 1 7.8 4.5" strokeLinecap="round" />
                          <path d="M20.9 11a9 9 0 0 1-3.4 8" strokeLinecap="round" />
                          <path d="M13 20.9a9 9 0 0 1-8.5-3.4" strokeLinecap="round" />
                          <path d="M3.1 13A9 9 0 0 1 8.5 3.7" strokeLinecap="round" />
                          <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
                        </svg>
                        {hasUnviewedStories && (
                          <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-[#202c33] bg-[#00a884]" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowInboxFabPopover(false);
                          setInboxFilter('calls');
                          if (isSocketConnected && isWhatsAppReady && socketRef.current) {
                            setInboxLoadingCalls(true);
                            socketRef.current.emit('inbox_get_calls');
                          }
                        }}
                        title={t.inboxFilterCalls}
                        className={`flex h-10 w-10 items-center justify-center rounded-full transition ${
                          !showInboxFabPopover && inboxFilter === 'calls'
                            ? 'bg-[#374248] text-[#e9edef]'
                            : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                        }`}
                      >
                        <Phone className="h-[19px] w-[19px]" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setInboxFabTab('contacts');
                          setShowInboxFabPopover(true);
                          if (isSocketConnected && isWhatsAppReady && socketRef.current) {
                            if (inboxContacts.length === 0) setInboxLoadingContacts(true);
                            socketRef.current.emit('inbox_get_contacts');
                          }
                        }}
                        title={t.inboxNewChatFabTitle}
                        className={`flex h-10 w-10 items-center justify-center rounded-full transition ${
                          showInboxFabPopover
                            ? 'bg-[#374248] text-[#00a884]'
                            : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                        }`}
                      >
                        <Users className="h-[20px] w-[20px]" />
                      </button>
                    </div>

                    <div className="flex flex-col items-center gap-2">
                      <a
                        href="https://web.whatsapp.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t.inboxOpenWebTitle}
                        className="flex h-10 w-10 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#00a884]"
                      >
                        <ExternalLink className="h-[18px] w-[18px]" />
                      </a>
                    </div>
                  </nav>

                  {/* Sidebar Kiri Ala WhatsApp Web */}
                  <aside
                    className={`${
                      mobileShowChatPanel ? 'hidden lg:flex' : 'flex'
                    } relative h-full min-h-0 flex-col overflow-hidden border-b border-[#222e35] bg-[#111b21] lg:border-b-0 lg:border-r`}
                  >
                    {/* Header Sidebar (#111b21 modern WhatsApp Web) */}
                    <div className="flex h-[59px] shrink-0 items-center justify-between gap-2 bg-[#111b21] px-4">
                      <h2 className="truncate text-[22px] font-bold tracking-tight text-[#e9edef]">
                        {inboxFilter === 'stories'
                          ? 'Status'
                          : inboxFilter === 'calls'
                            ? t.inboxFilterCalls
                            : t.inboxChatHeading}
                      </h2>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setInboxFabTab('contacts');
                            setShowInboxFabPopover(true);
                            if (isSocketConnected && isWhatsAppReady && socketRef.current) {
                              if (inboxContacts.length === 0) setInboxLoadingContacts(true);
                              socketRef.current.emit('inbox_get_contacts');
                            }
                          }}
                          title={t.inboxNewChatFabTitle}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#202c33] hover:text-[#e9edef]"
                        >
                          <MessageSquarePlus className="h-[20px] w-[20px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (inboxFilter === 'stories') {
                              if (socketRef.current && isSocketConnected && isWhatsAppReady) {
                                setInboxLoadingStories(true);
                                socketRef.current.emit('inbox_get_stories', { force: true });
                              }
                            } else {
                              handleRefreshInboxChats();
                            }
                          }}
                          disabled={!isSocketConnected || !isWhatsAppReady || inboxLoadingChats}
                          title={t.inboxRefreshTitle}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#202c33] hover:text-[#e9edef] disabled:opacity-40"
                        >
                          <RefreshCw className={`h-[18px] w-[18px] ${inboxLoadingChats || inboxLoadingStories ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowInboxNewChatBar((v) => !v)}
                          title={t.inboxStartPhoneTitle}
                          className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                            showInboxNewChatBar
                              ? 'bg-[#2a3942] text-[#00a884]'
                              : 'text-[#aebac1] hover:bg-[#202c33] hover:text-[#e9edef]'
                          }`}
                        >
                          <UserPlus className="h-[18px] w-[18px]" />
                        </button>
                      </div>
                    </div>

                    {/* Panel Pencarian & Filter Ala WhatsApp Web */}
                    <div className="space-y-2 bg-[#111b21] px-3 pb-2">
                      {showInboxNewChatBar && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleOpenChatByPhone();
                          }}
                          className="flex gap-1.5"
                        >
                          <input
                            type="text"
                            value={inboxOpenPhone}
                            onChange={(e) => setInboxOpenPhone(sanitizePrefixInput(e.target.value, true))}
                            placeholder={t.inboxPhonePlaceholder}
                            className="min-w-0 flex-1 rounded-lg bg-[#202c33] px-3 py-1.5 text-[13px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#00a884] tabular-nums"
                          />
                          <button
                            type="submit"
                            disabled={!isSocketConnected || !isWhatsAppReady || !inboxOpenPhone.trim()}
                            className="whitespace-nowrap rounded-lg bg-[#00a884] px-3 py-1.5 text-xs font-semibold text-[#111b21] hover:bg-[#06cf9c] disabled:opacity-40"
                          >
                            {t.inboxOpenBtn}
                          </button>
                        </form>
                      )}

                      <div className="relative flex h-[36px] items-center rounded-lg bg-[#202c33] px-3 transition focus-within:ring-1 focus-within:ring-[#00a884]/70">
                        {inboxSearchQuery ? (
                          <button
                            type="button"
                            onClick={() => setInboxSearchQuery('')}
                            className="mr-2 shrink-0 text-[#00a884] hover:text-[#06cf9c]"
                            aria-label={t.inboxClearSearch}
                          >
                            <ChevronLeft className="h-4 w-4" />
                          </button>
                        ) : (
                          <Search className="pointer-events-none mr-3 h-4 w-4 shrink-0 text-[#8696a0]" />
                        )}
                        <input
                          type="text"
                          value={inboxSearchQuery}
                          onChange={(e) => {
                            setInboxSearchQuery(e.target.value);
                            if (inboxContacts.length === 0 && socketRef.current && isSocketConnected && isWhatsAppReady) {
                              socketRef.current.emit('inbox_get_contacts');
                            }
                          }}
                          placeholder={t.inboxSearchPlaceholder}
                          className="w-full bg-transparent text-[13.5px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
                        />
                        {inboxSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setInboxSearchQuery('')}
                            className="ml-1 text-[#8696a0] hover:text-[#e9edef]"
                            aria-label={t.inboxClearSearch}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                        {(
                          [
                            { id: 'all', label: t.inboxFilterAll },
                            { id: 'unread', label: t.inboxFilterUnread },
                            { id: 'groups', label: t.inboxFilterGroups },
                            { id: 'calls', label: t.inboxFilterCalls },
                            { id: 'stories', label: t.inboxFilterStories },
                          ] as const
                        ).map((tab) => {
                          const active = inboxFilter === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => {
                                setInboxFilter(tab.id);
                                if (tab.id === 'calls' && isSocketConnected && isWhatsAppReady && socketRef.current) {
                                  setInboxLoadingCalls(true);
                                  socketRef.current.emit('inbox_get_calls');
                                }
                                if (tab.id === 'stories' && isSocketConnected && isWhatsAppReady && socketRef.current) {
                                  setInboxLoadingStories(true);
                                  socketRef.current.emit('inbox_get_stories', { force: inboxStories.length === 0 });
                                }
                              }}
                              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                                active
                                  ? 'bg-[#0a332c] text-[#00a884]'
                                  : 'bg-[#202c33] text-[#8696a0] hover:bg-[#2a3942] hover:text-[#e9edef]'
                              }`}
                            >
                              {tab.id === 'calls' && <Phone className="h-3 w-3" />}
                              {tab.id === 'stories' && <span className="h-2 w-2 rounded-full border-2 border-current" />}
                              {tab.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Daftar Percakapan / Log Panggilan */}
                    <div className="wa-scroll min-h-0 flex-1 overflow-y-auto bg-[#111b21] pb-20">
                      {!isWhatsAppReady ? (
                        <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-[13px] text-[#8696a0]">
                          <QrCode className="h-8 w-8 text-[#00a884]/70" />
                          <p>
                            {t.inboxNeedQrPrefix}{' '}
                            <strong className="text-[#e9edef]">{t.navTools}</strong> {t.inboxNeedQrSuffix}
                          </p>
                        </div>
                      ) : inboxFilter === 'stories' ? (
                        <div className="divide-y divide-[#222e35]/70">
                          <div className="flex items-center justify-between px-4 py-2.5">
                            <span className="text-[11.5px] font-semibold uppercase tracking-wide text-[#00a884]">
                              {t.inboxStoriesTitle}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                if (socketRef.current && isSocketConnected && isWhatsAppReady) {
                                  setInboxLoadingStories(true);
                                  socketRef.current.emit('inbox_get_stories', { force: true });
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-full bg-[#202c33] px-2.5 py-1 text-[11px] text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]"
                            >
                              <RefreshCw className={`h-3 w-3 ${inboxLoadingStories ? 'animate-spin' : ''}`} />
                              <span>{t.inboxRefreshTitle}</span>
                            </button>
                          </div>
                          {inboxLoadingStories && inboxStories.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-2.5 p-8 text-center text-[13px] text-[#8696a0]">
                              <Loader2 className="h-6 w-6 animate-spin text-[#00a884]" />
                              <p>{t.inboxStoriesLoading}</p>
                            </div>
                          ) : inboxStoriesError && inboxStories.length === 0 ? (
                            <div className="p-6 text-center text-[12.5px] text-amber-300">{inboxStoriesError}</div>
                          ) : inboxStories.length === 0 ? (
                            <div className="flex flex-col items-center justify-center gap-3 p-8 text-center text-[13px] text-[#8696a0]">
                              <Clock className="h-7 w-7 text-[#8696a0]/60" />
                              <p>{t.inboxStoriesEmpty}</p>
                              <button
                                type="button"
                                onClick={() => {
                                  if (socketRef.current && isSocketConnected && isWhatsAppReady) {
                                    setInboxLoadingStories(true);
                                    socketRef.current.emit('inbox_get_stories', { force: true });
                                  }
                                }}
                                className="inline-flex items-center gap-1.5 rounded-full bg-[#00a884] px-4 py-1.5 text-[12px] font-semibold text-[#111b21] shadow transition hover:bg-[#06cf9c]"
                              >
                                <RefreshCw className={`h-3.5 w-3.5 ${inboxLoadingStories ? 'animate-spin' : ''}`} />
                                <span>{lang === 'en' ? 'Reload Status' : 'Muat Ulang Status'}</span>
                              </button>
                            </div>
                          ) : (
                            <>
                              {(['recent', 'viewed'] as const).map((bucket) => {
                                const subset = inboxStories
                                  .map((g, idx) => ({
                                    g,
                                    idx,
                                    isUnseen:
                                      g.hasUnviewed &&
                                      g.items.some((it) => !it.viewed && !it.isFromMe && !storyViewedIds[it.id]),
                                  }))
                                  .filter(({ isUnseen }) => (bucket === 'recent' ? isUnseen : !isUnseen))
                                  .sort((a, b) => (b.g.latestTimestamp || 0) - (a.g.latestTimestamp || 0));
                                if (subset.length === 0) return null;
                                return (
                                  <div key={bucket}>
                                    <div className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8696a0]">
                                      {bucket === 'recent' ? t.inboxStoryRecent : t.inboxStoryViewed}
                                    </div>
                                      {subset.map(({ g, idx }) => {
                                        const latest = g.items[g.items.length - 1];
                                        const isGroupUnseen =
                                          g.hasUnviewed &&
                                          g.items.some((it) => !it.viewed && !it.isFromMe && !storyViewedIds[it.id]);
                                        const segCount = Math.max(1, Math.min(10, g.items.length));
                                        const circ = 2 * Math.PI * 22;
                                        const gap = segCount > 1 ? 4 : 0;
                                        const dash = segCount > 1 ? Math.max(2, circ / segCount - gap) : circ;
                                        return (
                                          <button
                                            key={g.authorId}
                                            type="button"
                                            onClick={() => {
                                              setStoryPaused(false);
                                              setActiveStoryGroupIdx(idx);
                                              const firstUnseen = g.items.findIndex(
                                                (it) => !it.viewed && !it.isFromMe && !storyViewedIds[it.id],
                                              );
                                              setActiveStoryItemIdx(firstUnseen >= 0 ? firstUnseen : 0);
                                            }}
                                            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-[#202c33]"
                                          >
                                            <div className="relative flex h-[50px] w-[50px] shrink-0 items-center justify-center">
                                              <svg viewBox="0 0 50 50" className="absolute inset-0 h-full w-full -rotate-90">
                                                <circle
                                                  cx="25"
                                                  cy="25"
                                                  r="22"
                                                  fill="none"
                                                  stroke={isGroupUnseen ? '#00a884' : '#667781'}
                                                  strokeWidth="2.4"
                                                  strokeLinecap="round"
                                                  strokeDasharray={segCount > 1 ? `${dash} ${gap}` : undefined}
                                                />
                                              </svg>
                                              <div className="flex h-[40px] w-[40px] items-center justify-center overflow-hidden rounded-full bg-[#2a3942] text-xs font-semibold text-[#e9edef]">
                                                {g.profilePicUrl ? (
                                                  <img
                                                    src={g.profilePicUrl}
                                                    alt={getStoryDisplayName(g)}
                                                    referrerPolicy="no-referrer"
                                                    className="h-full w-full object-cover"
                                                  />
                                                ) : (
                                                  (getStoryDisplayName(g) || '?').slice(0, 2).toUpperCase()
                                                )}
                                              </div>
                                            </div>
                                            <div className="min-w-0 flex-1 border-b border-[#222e35]/70 pb-2">
                                              <div className="flex items-center justify-between gap-2">
                                                <p className="truncate text-[15px] font-normal text-[#e9edef]">{getStoryDisplayName(g)}</p>
                                                <span className="shrink-0 text-[11px] text-[#8696a0] tabular-nums">
                                                  {g.items.length} story
                                                </span>
                                              </div>
                                              <p className="truncate text-[12.5px] text-[#8696a0]">
                                                {latest?.timestamp
                                                  ? formatChatTimestamp(latest.timestamp)
                                                  : ''}{' '}
                                                {latest?.hasMedia
                                                  ? latest.type === 'video'
                                                    ? '· Video'
                                                    : '· Foto'
                                                  : latest?.body
                                                    ? `· ${latest.body.slice(0, 32)}`
                                                    : ''}
                                              </p>
                                            </div>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  );
                                })}
                              </>
                            )}
                          </div>
                      ) : inboxFilter === 'calls' ? (
                        inboxLoadingCalls && filteredInboxCalls.length === 0 ? (
                          <div className="flex flex-col items-center justify-center gap-2.5 p-8 text-center text-[13px] text-[#8696a0]">
                            <Loader2 className="h-6 w-6 animate-spin text-[#00a884]" />
                            <p>{t.inboxLoadingCalls}</p>
                          </div>
                        ) : filteredInboxCalls.length === 0 ? (
                          <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-[13px] text-[#8696a0]">
                            <Phone className="h-7 w-7 text-[#8696a0]/60" />
                            <p>{t.inboxNoCalls}</p>
                          </div>
                        ) : (
                          filteredInboxCalls.map((call) => {
                            const avatarBroken = brokenAvatarMap[call.chatId];
                            const safeCallName = getSafeChatDisplayName(call.chatId, call.name, call.phoneDigits);
                            const callLabel = call.isMissed
                              ? call.isVideo
                                ? t.inboxCallMissedVideo
                                : t.inboxCallMissedVoice
                              : call.isOutgoing
                                ? call.isVideo
                                  ? t.inboxCallOutgoingVideo
                                  : t.inboxCallOutgoingVoice
                                : call.isVideo
                                  ? t.inboxCallIncomingVideo
                                  : t.inboxCallIncomingVoice;
                            const durStr = formatCallDuration(call.durationSec);
                            return (
                              <button
                                key={call.id}
                                type="button"
                                onClick={() => handleOpenCallChat(call)}
                                className={`flex h-[72px] w-full items-center gap-3 px-3 text-left transition-colors ${
                                  call.chatId === activeChatId ? 'bg-[#2a3942]' : 'hover:bg-[#202c33]'
                                }`}
                              >
                                {call.profilePicUrl && !avatarBroken ? (
                                  <img
                                    src={call.profilePicUrl}
                                    alt={safeCallName}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenAvatarMap((prev) => ({ ...prev, [call.chatId]: true }))
                                    }
                                    className="h-[49px] w-[49px] shrink-0 rounded-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-[49px] w-[49px] shrink-0 items-center justify-center rounded-full bg-[#6a7175]/35 text-[15px] font-medium text-[#d1d7db]">
                                    {getAvatarInitials(safeCallName)}
                                  </div>
                                )}
                                <div className="flex h-full min-w-0 flex-1 flex-col justify-center border-b border-[#222e35] pr-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className={`truncate text-[15px] font-normal ${
                                        call.isMissed ? 'text-[#f15c6d]' : 'text-[#e9edef]'
                                      }`}
                                    >
                                      {safeCallName}
                                    </span>
                                    <span className="shrink-0 text-[11px] text-[#8696a0] tabular-nums">
                                      {formatMessageTime(call.timestamp)}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-center justify-between gap-2">
                                    <p className="inline-flex min-w-0 items-center gap-1.5 truncate text-[13px] text-[#8696a0]">
                                      {call.isMissed ? (
                                        <PhoneMissed className="h-3.5 w-3.5 shrink-0 text-[#f15c6d]" />
                                      ) : call.isOutgoing ? (
                                        <PhoneOutgoing className="h-3.5 w-3.5 shrink-0 text-[#00a884]" />
                                      ) : (
                                        <PhoneIncoming className="h-3.5 w-3.5 shrink-0 text-[#53bdeb]" />
                                      )}
                                      <span className="truncate">
                                        {callLabel}
                                        {durStr ? ` · ${durStr}` : ''}
                                      </span>
                                    </p>
                                    {call.isVideo ? (
                                      <Video className="h-4 w-4 shrink-0 text-[#00a884]" />
                                    ) : (
                                      <Phone className="h-3.5 w-3.5 shrink-0 text-[#00a884]" />
                                    )}
                                  </div>
                                </div>
                              </button>
                            );
                          })
                        )
                      ) : (
                        <>
                          {inboxFilter === 'all' && !inboxSearchQuery.trim() && inboxStories.length > 0 && (
                            <div className="border-b border-[#222e35]/70 bg-[#111b21] px-3 py-2.5">
                              <div className="mb-1.5 flex items-center justify-between px-0.5">
                                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#8696a0]">
                                  {t.inboxStoriesTitle}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setInboxFilter('stories');
                                    if (isSocketConnected && isWhatsAppReady && socketRef.current) {
                                      setInboxLoadingStories(true);
                                      socketRef.current.emit('inbox_get_stories', { force: inboxStories.length === 0 });
                                    }
                                  }}
                                  className="text-[10.5px] font-medium text-[#00a884] hover:underline"
                                >
                                  {lang === 'en' ? 'View all' : 'Lihat semua'}
                                </button>
                              </div>
                              <div className="wa-story-strip flex gap-2.5 overflow-x-auto pb-0.5">
                                {inboxStories
                                  .map((g, idx) => ({
                                    g,
                                    idx,
                                    isUnseen:
                                      g.hasUnviewed &&
                                      g.items.some((it) => !it.viewed && !it.isFromMe && !storyViewedIds[it.id]),
                                  }))
                                  .sort((a, b) => {
                                    if (a.isUnseen !== b.isUnseen) return a.isUnseen ? -1 : 1;
                                    return (b.g.latestTimestamp || 0) - (a.g.latestTimestamp || 0);
                                  })
                                  .map(({ g, idx, isUnseen }) => (
                                    <button
                                      key={g.authorId}
                                      type="button"
                                      onClick={() => {
                                        setStoryPaused(false);
                                        setActiveStoryGroupIdx(idx);
                                        const firstUnseen = g.items.findIndex(
                                          (it) => !it.viewed && !it.isFromMe && !storyViewedIds[it.id],
                                        );
                                        setActiveStoryItemIdx(firstUnseen >= 0 ? firstUnseen : 0);
                                      }}
                                      className="group flex w-[54px] shrink-0 flex-col items-center gap-1"
                                    >
                                      <div
                                        className={`flex h-[44px] w-[44px] items-center justify-center rounded-full p-[2px] transition group-hover:scale-105 ${
                                          isUnseen
                                            ? 'bg-gradient-to-tr from-[#00a884] via-[#25d366] to-[#34b7f1]'
                                            : 'bg-[#667781]/60'
                                        }`}
                                      >
                                        <div className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-[#2a3942] ring-2 ring-[#111b21] text-[11px] font-semibold text-[#e9edef]">
                                          {g.profilePicUrl ? (
                                            <img
                                              src={g.profilePicUrl}
                                              alt={getStoryDisplayName(g)}
                                              referrerPolicy="no-referrer"
                                              className="h-full w-full object-cover"
                                            />
                                          ) : (
                                            (getStoryDisplayName(g) || '?').slice(0, 2).toUpperCase()
                                          )}
                                        </div>
                                      </div>
                                      <span className="w-full truncate text-center text-[10.5px] text-[#d1d7db]">
                                        {(getStoryDisplayName(g) || '?').split(' ')[0]}
                                      </span>
                                    </button>
                                  ))}
                              </div>
                            </div>
                          )}
                          {filteredInboxChats.length === 0 && matchingContactsInMainSearch.length === 0 ? (
                            <div className="space-y-3 p-8 text-center text-[13px] text-[#8696a0]">
                              <p>{t.inboxNoChats}</p>
                              {inboxSearchQuery.replace(/[^0-9]/g, '').length >= 8 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    handleOpenChatByPhone(inboxSearchQuery.replace(/[^0-9]/g, ''));
                                    setInboxSearchQuery('');
                                  }}
                                  className="inline-flex items-center gap-2 rounded-full bg-[#00a884] px-4 py-2 text-xs font-semibold text-[#111b21] hover:bg-[#06cf9c]"
                                >
                                  <MessageSquarePlus className="h-4 w-4" />
                                  <span>Chat +{inboxSearchQuery.replace(/[^0-9]/g, '')}</span>
                                </button>
                              )}
                            </div>
                          ) : null}
                          {filteredInboxChats.map((chat) => {
                            const isActive = chat.id === activeChatId;
                            const avatarBroken = brokenAvatarMap[chat.id];
                            const safeChatName = getSafeChatDisplayName(chat.id, chat.name, chat.phoneDigits);
                            return (
                              <button
                                key={chat.id}
                                type="button"
                                onClick={() => handleSelectInboxChat(chat)}
                                className={`flex h-[72px] w-full items-center gap-3 px-3 text-left transition-colors ${
                                  isActive ? 'bg-[#2a3942]' : 'hover:bg-[#202c33]'
                                }`}
                              >
                                {chat.profilePicUrl && !avatarBroken ? (
                                  <img
                                    src={chat.profilePicUrl}
                                    alt={safeChatName}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenAvatarMap((prev) => ({ ...prev, [chat.id]: true }))
                                    }
                                    className="h-[49px] w-[49px] shrink-0 rounded-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-[49px] w-[49px] shrink-0 items-center justify-center rounded-full bg-[#6a7175]/35 text-[15px] font-medium text-[#d1d7db]">
                                    {getAvatarInitials(safeChatName)}
                                  </div>
                                )}
                                <div className="flex h-full min-w-0 flex-1 flex-col justify-center border-b border-[#222e35] pr-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate text-[16px] font-normal text-[#e9edef]">
                                      {safeChatName}
                                    </span>
                                    <span
                                      className={`shrink-0 text-[12px] tabular-nums ${
                                        chat.unreadCount > 0 ? 'text-[#00a884]' : 'text-[#8696a0]'
                                      }`}
                                    >
                                      {formatChatTimestamp(chat.timestamp)}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-center justify-between gap-2">
                                    <p className="inline-flex min-w-0 items-center gap-1 truncate text-[13.5px] text-[#8696a0]">
                                      {chat.lastMessageFromMe && renderAckIcon(chat.lastMessageAck, true)}
                                      <span className="truncate">
                                        {chat.lastMessagePreview || t.inboxNoMessages}
                                      </span>
                                    </p>
                                    {chat.unreadCount > 0 && (
                                      <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#00a884] px-1.5 text-[11px] font-semibold text-[#111b21] tabular-nums">
                                        {chat.unreadCount}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                          {matchingContactsInMainSearch.length > 0 && (
                            <div className="pt-2">
                              <div className="px-4 py-2 text-[12px] font-medium uppercase tracking-wide text-[#00a884]">
                                Kontak
                              </div>
                              {matchingContactsInMainSearch.map((c) => (
                                <button
                                  key={`search-c-${c.phoneDigits}`}
                                  type="button"
                                  onClick={() => {
                                    handleOpenChatByPhone(c.phoneDigits);
                                    setInboxSearchQuery('');
                                  }}
                                  className="flex h-[68px] w-full items-center gap-3 px-3 text-left transition-colors hover:bg-[#202c33]"
                                >
                                  {c.profilePicUrl ? (
                                    <img
                                      src={c.profilePicUrl}
                                      alt={c.name}
                                      referrerPolicy="no-referrer"
                                      className="h-[46px] w-[46px] shrink-0 rounded-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[#6a7175]/35 text-[14px] font-medium text-[#d1d7db]">
                                      {getAvatarInitials(c.name || c.phoneDigits)}
                                    </div>
                                  )}
                                  <div className="flex h-full min-w-0 flex-1 flex-col justify-center border-b border-[#222e35] pr-1">
                                    <p className="truncate text-[15.5px] font-normal text-[#e9edef]">{c.name}</p>
                                    <p className="truncate text-[12.5px] text-[#8696a0] tabular-nums">+{c.phoneDigits}</p>
                                  </div>
                                </button>
                              ))}
                            </div>
                          )}
                          {inboxSearchQuery.replace(/[^0-9]/g, '').length >= 8 && (
                            <button
                              type="button"
                              onClick={() => {
                                handleOpenChatByPhone(inboxSearchQuery.replace(/[^0-9]/g, ''));
                                setInboxSearchQuery('');
                              }}
                              className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-[#00a884] hover:bg-[#202c33]"
                            >
                              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#00a884]/20 text-[#00a884]">
                                <MessageSquarePlus className="h-5 w-5" />
                              </div>
                              <span>Mulai chat dengan +{inboxSearchQuery.replace(/[^0-9]/g, '')}</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>

                    {/* Panel Balon WhatsApp Web: Daftar Kontak, Tambah Kontak, & Buat Grup Baru */}
                    {showInboxFabPopover && (
                      <div className="absolute inset-0 z-30 flex flex-col bg-[#111b21]">
                        <div className="flex h-[59px] shrink-0 items-center justify-between gap-2 bg-[#202c33] px-4">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <button
                              type="button"
                              onClick={() => setShowInboxFabPopover(false)}
                              aria-label="Kembali"
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]"
                            >
                              <ChevronLeft className="h-5 w-5" />
                            </button>
                            <span className="truncate text-[15px] font-semibold text-[#e9edef]">
                              {inboxFabTab === 'contacts'
                                ? t.inboxFabTabContacts
                                : inboxFabTab === 'add'
                                  ? t.inboxFabTabAddContact
                                  : t.inboxFabTabNewGroup}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (socketRef.current && isSocketConnected && isWhatsAppReady) {
                                setInboxLoadingContacts(true);
                                socketRef.current.emit('inbox_get_contacts');
                              }
                            }}
                            title="Segarkan kontak"
                            className="flex h-8 w-8 items-center justify-center rounded-full text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]"
                          >
                            <RefreshCw className={`h-4 w-4 ${inboxLoadingContacts ? 'animate-spin' : ''}`} />
                          </button>
                        </div>

                        <div className="grid grid-cols-3 gap-1 border-b border-[#222e35] bg-[#111b21] p-2">
                          {(
                            [
                              { id: 'contacts', label: t.inboxFabTabContacts, icon: Users },
                              { id: 'add', label: t.inboxFabTabAddContact, icon: UserPlus },
                              { id: 'group', label: t.inboxFabTabNewGroup, icon: MessageSquarePlus },
                            ] as const
                          ).map((item) => {
                            const IconComp = item.icon;
                            const active = inboxFabTab === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  setInboxFabTab(item.id);
                                  setSaveContactMsg(null);
                                  setCreateGroupMsg(null);
                                }}
                                className={`inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold transition ${
                                  active
                                    ? 'bg-[#0a332c] text-[#00a884]'
                                    : 'bg-[#202c33] text-[#8696a0] hover:bg-[#2a3942] hover:text-[#e9edef]'
                                }`}
                              >
                                <IconComp className="h-3.5 w-3.5" />
                                <span className="truncate">{item.label}</span>
                              </button>
                            );
                          })}
                        </div>

                        {inboxFabTab === 'contacts' && (
                          <div className="flex min-h-0 flex-1 flex-col">
                            <div className="space-y-2 border-b border-[#222e35] bg-[#111b21] px-3 py-2.5">
                              <div className="flex h-[36px] items-center rounded-lg bg-[#202c33] px-3 focus-within:ring-1 focus-within:ring-[#00a884]/70">
                                <Search className="h-4 w-4 shrink-0 text-[#8696a0]" />
                                <input
                                  type="text"
                                  value={inboxContactSearch}
                                  onChange={(e) => setInboxContactSearch(e.target.value)}
                                  placeholder="Cari nama atau nomor"
                                  autoFocus
                                  className="w-full bg-transparent px-3 text-[13.5px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
                                />
                                {inboxContactSearch && (
                                  <button
                                    type="button"
                                    onClick={() => setInboxContactSearch('')}
                                    className="text-[#8696a0] hover:text-[#e9edef]"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const digits = inboxFabPhone.trim();
                                  if (!digits) return;
                                  handleOpenChatByPhone(digits);
                                  setInboxFabPhone('');
                                  setShowInboxFabPopover(false);
                                }}
                                className="flex gap-1.5"
                              >
                                <input
                                  type="text"
                                  value={inboxFabPhone}
                                  onChange={(e) => setInboxFabPhone(sanitizePrefixInput(e.target.value, true))}
                                  placeholder={t.inboxPhonePlaceholder}
                                  className="min-w-0 flex-1 rounded-lg bg-[#202c33] px-3 py-1.5 text-[12.5px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#00a884] tabular-nums"
                                />
                                <button
                                  type="submit"
                                  disabled={!isSocketConnected || !isWhatsAppReady || !inboxFabPhone.trim()}
                                  className="whitespace-nowrap rounded-lg bg-[#00a884] px-3 py-1.5 text-[11.5px] font-semibold text-[#111b21] hover:bg-[#06cf9c] disabled:opacity-40"
                                >
                                  {t.inboxOpenBtn}
                                </button>
                              </form>
                            </div>
                            <div className="wa-scroll min-h-0 flex-1 overflow-y-auto pb-16">
                              {/* Baris Aksi Atas Ala WhatsApp Web: Grup Baru & Kontak Baru */}
                              {!inboxContactSearch.trim() && (
                                <div className="border-b border-[#222e35]/70">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInboxFabTab('group');
                                      setCreateGroupMsg(null);
                                    }}
                                    className="flex h-[68px] w-full items-center gap-3.5 px-4 text-left transition hover:bg-[#202c33]"
                                  >
                                    <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21]">
                                      <Users className="h-5 w-5" />
                                    </div>
                                    <span className="text-[15.5px] font-normal text-[#e9edef]">{t.inboxFabTabNewGroup}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInboxFabTab('add');
                                      setSaveContactMsg(null);
                                    }}
                                    className="flex h-[68px] w-full items-center gap-3.5 px-4 text-left transition hover:bg-[#202c33]"
                                  >
                                    <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21]">
                                      <UserPlus className="h-5 w-5" />
                                    </div>
                                    <span className="text-[15.5px] font-normal text-[#e9edef]">{t.inboxFabTabAddContact}</span>
                                  </button>
                                </div>
                              )}
                              <div className="px-6 py-3 text-[13px] font-medium uppercase tracking-wide text-[#00a884]">
                                Kontak di WhatsApp
                              </div>
                              {inboxLoadingContacts && inboxContacts.length === 0 ? (
                                <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-[12.5px] text-[#8696a0]">
                                  <Loader2 className="h-5 w-5 animate-spin text-[#00a884]" />
                                  <p>{t.inboxContactsLoading}</p>
                                </div>
                              ) : inboxContactsError && inboxContacts.length === 0 ? (
                                <p className="p-6 text-center text-[12px] text-amber-300">{inboxContactsError}</p>
                              ) : groupedFabContacts.length === 0 ? (
                                <p className="p-6 text-center text-[12.5px] text-[#8696a0]">
                                  {t.inboxContactsEmpty}
                                </p>
                              ) : (
                                groupedFabContacts.map((bucket) => (
                                  <div key={`letter-${bucket.letter}`}>
                                    <div className="sticky top-0 z-10 bg-[#111b21] px-6 py-2 text-[14px] font-medium text-[#00a884]">
                                      {bucket.letter}
                                    </div>
                                    {bucket.items.map((c) => (
                                      <button
                                        key={c.phoneDigits}
                                        type="button"
                                        onClick={() => {
                                          handleOpenChatByPhone(c.phoneDigits);
                                          setShowInboxFabPopover(false);
                                        }}
                                        className="flex h-[68px] w-full items-center gap-3.5 px-4 text-left transition hover:bg-[#202c33]"
                                      >
                                        <div className="flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#6a7175]/35 text-[14px] font-medium text-[#d1d7db]">
                                          {c.profilePicUrl ? (
                                            <img
                                              src={c.profilePicUrl}
                                              alt={c.name}
                                              referrerPolicy="no-referrer"
                                              className="h-full w-full object-cover"
                                            />
                                          ) : (
                                            getAvatarInitials(c.name || c.phoneDigits)
                                          )}
                                        </div>
                                        <div className="flex h-full min-w-0 flex-1 flex-col justify-center border-b border-[#222e35]/70">
                                          <p className="truncate text-[16px] font-normal text-[#e9edef]">{c.name}</p>
                                          <p className="truncate text-[12.5px] text-[#8696a0] tabular-nums">
                                            +{c.phoneDigits}
                                            {c.isCustom ? ' · Disimpan' : ''}
                                          </p>
                                        </div>
                                      </button>
                                    ))}
                                  </div>
                                ))
                              )}
                            </div>
                          </div>
                        )}

                        {inboxFabTab === 'add' && (
                          <div className="flex-1 overflow-y-auto p-4 space-y-3">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-[#aebac1]">Nama Kontak</label>
                              <input
                                type="text"
                                value={newContactName}
                                onChange={(e) => setNewContactName(e.target.value)}
                                placeholder={t.inboxAddContactNamePlaceholder}
                                maxLength={60}
                                className="w-full rounded-lg border border-[#2f3d45] bg-[#202c33] px-3 py-2 text-[13px] text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-[#aebac1]">Nomor WhatsApp</label>
                              <input
                                type="text"
                                value={newContactPhone}
                                onChange={(e) => setNewContactPhone(sanitizePrefixInput(e.target.value, true))}
                                placeholder={t.inboxAddContactPhonePlaceholder}
                                className="w-full rounded-lg border border-[#2f3d45] bg-[#202c33] px-3 py-2 text-[13px] text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none tabular-nums"
                              />
                            </div>
                            {saveContactMsg && (
                              <div
                                className={`rounded-lg border px-3 py-2 text-[11.5px] ${
                                  saveContactMsg.ok
                                    ? 'border-[#00a884]/45 bg-[#0a332c] text-[#6ee7b7]'
                                    : 'border-red-500/45 bg-red-950/40 text-red-300'
                                }`}
                              >
                                {saveContactMsg.text}
                              </div>
                            )}
                            <div className="flex gap-2 pt-1">
                              <button
                                type="button"
                                disabled={savingContact || !newContactName.trim() || !newContactPhone.trim()}
                                onClick={() => {
                                  if (!socketRef.current) return;
                                  setSavingContact(true);
                                  setSaveContactMsg(null);
                                  saveAndChatAfterRef.current = false;
                                  socketRef.current.emit('inbox_save_contact', {
                                    name: newContactName.trim(),
                                    phoneNumber: newContactPhone.trim(),
                                  });
                                }}
                                className="flex-1 rounded-lg border border-[#00a884]/60 bg-[#0a332c] px-3 py-2 text-xs font-semibold text-[#00a884] transition hover:bg-[#00a884]/20 disabled:opacity-45"
                              >
                                {savingContact ? 'Menyimpan...' : t.inboxSaveContactBtn}
                              </button>
                              <button
                                type="button"
                                disabled={savingContact || !newContactName.trim() || !newContactPhone.trim()}
                                onClick={() => {
                                  if (!socketRef.current) return;
                                  setSavingContact(true);
                                  setSaveContactMsg(null);
                                  saveAndChatAfterRef.current = true;
                                  socketRef.current.emit('inbox_save_contact', {
                                    name: newContactName.trim(),
                                    phoneNumber: newContactPhone.trim(),
                                  });
                                }}
                                className="flex-1 rounded-lg bg-[#00a884] px-3 py-2 text-xs font-semibold text-[#111b21] transition hover:bg-[#06cf9c] disabled:opacity-45"
                              >
                                {t.inboxSaveAndChatBtn}
                              </button>
                            </div>
                          </div>
                        )}

                        {inboxFabTab === 'group' && (
                          <div className="flex min-h-0 flex-1 flex-col">
                            <div className="space-y-2.5 border-b border-[#222e35] p-3">
                              <input
                                type="text"
                                value={newGroupTitle}
                                onChange={(e) => setNewGroupTitle(e.target.value)}
                                placeholder={t.inboxGroupNamePlaceholder}
                                maxLength={100}
                                className="w-full rounded-lg border border-[#2f3d45] bg-[#202c33] px-3 py-2 text-[13px] text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none"
                              />
                              <div className="flex h-[34px] items-center rounded-lg bg-[#202c33] px-2.5 focus-within:ring-1 focus-within:ring-[#00a884]/70">
                                <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-[#8696a0]" />
                                <input
                                  type="text"
                                  value={groupContactSearch}
                                  onChange={(e) => setGroupContactSearch(e.target.value)}
                                  placeholder="Cari nama peserta..."
                                  className="w-full bg-transparent text-[12.5px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
                                />
                              </div>
                              {newGroupSelectedPhones.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                                  {newGroupSelectedPhones.map((digits) => {
                                    const found = inboxContacts.find((x) => x.phoneDigits === digits);
                                    return (
                                      <button
                                        key={`chip-${digits}`}
                                        type="button"
                                        onClick={() => setNewGroupSelectedPhones((prev) => prev.filter((p) => p !== digits))}
                                        className="inline-flex items-center gap-1 rounded-full bg-[#202c33] border border-[#00a884]/45 px-2.5 py-0.5 text-[11px] text-[#e9edef] hover:bg-red-950/60"
                                      >
                                        <span className="max-w-[120px] truncate">{found ? found.name : `+${digits}`}</span>
                                        <X className="h-3 w-3 text-[#8696a0]" />
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const cleaned = newGroupManualPhone.replace(/[^0-9]/g, '');
                                  if (cleaned.length < 8) return;
                                  setNewGroupSelectedPhones((prev) =>
                                    prev.includes(cleaned) ? prev : [...prev, cleaned],
                                  );
                                  setNewGroupManualPhone('');
                                }}
                                className="flex gap-1.5"
                              >
                                <input
                                  type="text"
                                  value={newGroupManualPhone}
                                  onChange={(e) => setNewGroupManualPhone(sanitizePrefixInput(e.target.value, true))}
                                  placeholder={t.inboxGroupAddPhonePlaceholder}
                                  className="min-w-0 flex-1 rounded-lg border border-[#2f3d45] bg-[#182229] px-3 py-1.5 text-[12px] text-[#e9edef] placeholder-[#8696a0] focus:border-[#00a884] focus:outline-none tabular-nums"
                                />
                                <button
                                  type="submit"
                                  className="rounded-lg bg-[#2a3942] px-3 py-1.5 text-[11.5px] font-semibold text-[#e9edef] hover:bg-[#374248]"
                                >
                                  +
                                </button>
                              </form>
                              <div className="flex items-center justify-between text-[11px] text-[#8696a0]">
                                <span>
                                  {t.inboxGroupSelectedLabel}:{' '}
                                  <strong className="text-[#00a884]">{newGroupSelectedPhones.length}</strong>
                                </span>
                                {newGroupSelectedPhones.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setNewGroupSelectedPhones([])}
                                    className="text-red-300 hover:underline"
                                  >
                                    Reset
                                  </button>
                                )}
                              </div>
                              {createGroupMsg && (
                                <div
                                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                                    createGroupMsg.ok
                                      ? 'border-[#00a884]/45 bg-[#0a332c] text-[#6ee7b7]'
                                      : 'border-red-500/45 bg-red-950/40 text-red-300'
                                  }`}
                                >
                                  {createGroupMsg.text}
                                </div>
                              )}
                              <button
                                type="button"
                                disabled={
                                  creatingGroup ||
                                  !newGroupTitle.trim() ||
                                  newGroupSelectedPhones.length === 0 ||
                                  !isWhatsAppReady
                                }
                                onClick={() => {
                                  if (!socketRef.current) return;
                                  setCreatingGroup(true);
                                  setCreateGroupMsg(null);
                                  socketRef.current.emit('inbox_create_group', {
                                    title: newGroupTitle.trim(),
                                    participants: newGroupSelectedPhones,
                                  });
                                }}
                                className="w-full rounded-lg bg-[#00a884] px-3 py-2 text-xs font-bold text-[#111b21] transition hover:bg-[#06cf9c] disabled:opacity-45"
                              >
                                {creatingGroup ? 'Membuat grup...' : t.inboxCreateGroupBtn}
                              </button>
                            </div>
                            <div className="wa-scroll min-h-0 flex-1 overflow-y-auto pb-16">
                              {filteredGroupContacts.map((c) => {
                                const selected = newGroupSelectedPhones.includes(c.phoneDigits);
                                return (
                                  <button
                                    key={`grp-${c.phoneDigits}`}
                                    type="button"
                                    onClick={() =>
                                      setNewGroupSelectedPhones((prev) =>
                                        prev.includes(c.phoneDigits)
                                          ? prev.filter((p) => p !== c.phoneDigits)
                                          : [...prev, c.phoneDigits],
                                      )
                                    }
                                    className={`flex h-[60px] w-full items-center gap-3 border-b border-[#222e35]/40 px-4 text-left transition ${
                                      selected ? 'bg-[#0a332c]/70' : 'hover:bg-[#202c33]'
                                    }`}
                                  >
                                    <span
                                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                                        selected
                                          ? 'border-[#00a884] bg-[#00a884] text-[#111b21]'
                                          : 'border-[#54656f]'
                                      }`}
                                    >
                                      {selected && <Check className="h-3.5 w-3.5" />}
                                    </span>
                                    <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#6a7175]/35 text-[11px] font-medium text-[#d1d7db]">
                                      {c.profilePicUrl ? (
                                        <img src={c.profilePicUrl} alt={c.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                                      ) : (
                                        getAvatarInitials(c.name || c.phoneDigits)
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-[14px] font-normal text-[#e9edef]">{c.name}</p>
                                      <p className="truncate text-[11.5px] text-[#8696a0] tabular-nums">+{c.phoneDigits}</p>
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowInboxFabPopover((v) => {
                          const next = !v;
                          if (next && isSocketConnected && isWhatsAppReady && socketRef.current) {
                            setInboxFabTab('contacts');
                            setInboxLoadingContacts(true);
                            socketRef.current.emit('inbox_get_contacts');
                          }
                          return next;
                        });
                      }}
                      title={t.inboxNewChatFabTitle}
                      aria-label={t.inboxNewChatFabTitle}
                      aria-expanded={showInboxFabPopover}
                      className="absolute bottom-4 right-4 z-20 flex h-12 w-12 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] shadow-[0_6px_18px_rgba(0,0,0,0.45)] transition-transform hover:scale-105 hover:bg-[#06cf9c] active:scale-95"
                    >
                      {showInboxFabPopover ? (
                        <X className="h-5 w-5" />
                      ) : (
                        <MessageSquarePlus className="h-5 w-5" />
                      )}
                    </button>
                  </aside>

                  {/* Panel Percakapan Kanan Ala WhatsApp Web + Drag & Drop */}
                  <section
                    onDragEnter={handleInboxDragEnter}
                    onDragOver={handleInboxDragOver}
                    onDragLeave={handleInboxDragLeave}
                    onDrop={handleInboxDrop}
                    className={`${
                      mobileShowChatPanel ? 'flex' : 'hidden lg:flex'
                    } relative h-full min-h-0 flex-col overflow-hidden bg-[#222e35]`}
                  >
                    {isDraggingMedia && activeChatId && (
                      <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center bg-[#0b141a]/90 p-6 text-center backdrop-blur-sm">
                        <div className="flex max-w-sm flex-col items-center rounded-2xl border-2 border-dashed border-[#00a884] bg-[#182229] px-6 py-8 shadow-2xl">
                          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#00a884]/20 text-[#00a884]">
                            <Upload className="h-7 w-7" />
                          </div>
                          <p className="text-sm font-semibold text-[#e9edef]">{t.inboxDropTitle}</p>
                          <p className="mt-1.5 text-xs text-[#8696a0]">{t.inboxDropSubtitle}</p>
                        </div>
                      </div>
                    )}

                    {!activeChatId || !activeChatInfo ? (
                      <div className="flex flex-1 flex-col items-center justify-center border-b-[6px] border-[#00a884] bg-[#222e35] p-8 text-center">
                        <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-[#111b21] text-[#00a884]">
                          <MessageSquare className="h-9 w-9" />
                        </div>
                        <h3 className="text-[24px] font-light text-[#e9edef]">{t.inboxWelcomeTitle}</h3>
                        <p className="mt-2.5 max-w-md text-[13px] leading-relaxed text-[#8696a0]">
                          {t.inboxWelcomeDesc}
                        </p>
                        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setShowInboxNewChatBar(true)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#00a884] px-4 py-2 text-xs font-semibold text-[#111b21] hover:bg-[#06cf9c]"
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            {t.inboxOpenByPhone}
                          </button>
                          <a
                            href="https://web.whatsapp.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#3b4a54] bg-[#111b21] px-4 py-2 text-xs font-medium text-[#e9edef] hover:border-[#00a884] hover:text-[#00a884]"
                          >
                            {t.inboxOpenWaWeb}
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                        <div className="mt-10 flex items-center gap-1.5 text-[11px] text-[#8696a0]/80">
                          <Shield className="h-3.5 w-3.5 text-[#00a884]/75" />
                          <span>{t.inboxE2eeFooter}</span>
                        </div>
                        <p className="mt-6 text-[11px] text-[#667781]">
                          {t.inboxIframeNote}
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* Header Chat (#202c33) dengan Status Online / Terakhir Dilihat */}
                        <div className="flex h-[59px] shrink-0 items-center justify-between gap-2 bg-[#202c33] px-3 sm:gap-3 sm:px-4">
                          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                            <button
                              type="button"
                              onClick={() => setMobileShowChatPanel(false)}
                              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#aebac1] hover:bg-[#2a3942] lg:hidden"
                              aria-label={t.inboxBackToList}
                            >
                              <ChevronLeft className="h-5 w-5" />
                            </button>
                            {(() => {
                              const headerValidDigits = getValidDisplayPhoneDigits(activeChatInfo.id, activeChatInfo.phoneDigits);
                              const headerSafeName = getSafeChatDisplayName(activeChatInfo.id, activeChatInfo.name, headerValidDigits);
                              return (
                                <>
                                  {activeChatInfo.profilePicUrl && !brokenAvatarMap[activeChatInfo.id] ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openPhotoPreview(
                                          [
                                            {
                                              url: activeChatInfo.profilePicUrl as string,
                                              label: headerSafeName,
                                              subtitle: headerValidDigits
                                                ? `+${headerValidDigits}`
                                                : activeChatInfo.isGroup
                                                  ? t.inboxGroup
                                                  : t.inboxContact,
                                              waLinkDigits: headerValidDigits || undefined,
                                            },
                                          ],
                                          0,
                                        )
                                      }
                                      title={t.viewPhoto}
                                      className="shrink-0 cursor-zoom-in rounded-full focus:outline-none focus:ring-2 focus:ring-[#00a884]"
                                    >
                                      <img
                                        src={activeChatInfo.profilePicUrl}
                                        alt={headerSafeName}
                                        referrerPolicy="no-referrer"
                                        onError={() =>
                                          setBrokenAvatarMap((prev) => ({
                                            ...prev,
                                            [activeChatInfo.id]: true,
                                          }))
                                        }
                                        className="h-10 w-10 rounded-full object-cover"
                                      />
                                    </button>
                                  ) : (
                                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#6a7175]/35 text-sm font-medium text-[#d1d7db]">
                                      {getAvatarInitials(headerSafeName)}
                                    </div>
                                  )}
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                      <h3 className="truncate text-[15px] font-medium text-[#e9edef]">
                                        {headerSafeName}
                                      </h3>
                                      {headerValidDigits && (
                                        <a
                                          href={`https://wa.me/${headerValidDigits}`}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-0.5 text-[11px] text-[#8696a0] hover:text-[#00a884] hover:underline tabular-nums"
                                        >
                                          +{headerValidDigits}
                                          <ExternalLink className="h-2.5 w-2.5" />
                                        </a>
                                      )}
                                    </div>
                              {(() => {
                                const livePresence = chatPresenceMap[activeChatInfo.id];
                                const presenceStr = activeChatInfo.isGroup
                                  ? activeChatInfo.participantCount && activeChatInfo.participantCount > 0
                                    ? `${t.inboxGroup} · ${t.inboxParticipantsCount(activeChatInfo.participantCount)}`
                                    : t.inboxGroup
                                  : formatPresenceLabel(livePresence);
                                const isActiveState = Boolean(
                                  !activeChatInfo.isGroup &&
                                    livePresence &&
                                    (livePresence.isOnline ||
                                      livePresence.state === 'available' ||
                                      livePresence.state === 'composing' ||
                                      livePresence.state === 'recording'),
                                );
                                return (
                                  <div className="flex items-center gap-1.5 text-[12px] leading-tight">
                                    {isActiveState && (
                                      <span className="h-2 w-2 shrink-0 rounded-full bg-[#00a884]" aria-hidden="true" />
                                    )}
                                    <span
                                      className={`truncate ${
                                        isActiveState ? 'font-medium text-[#00a884]' : 'text-[#8696a0]'
                                      }`}
                                    >
                                      {presenceStr}
                                    </span>
                                  </div>
                                );
                              })()}
                            </div>
                                </>
                              );
                            })()}
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (!socketRef.current) return;
                                setInboxLoadingMessages(true);
                                socketRef.current.emit('inbox_get_messages', {
                                  chatId: activeChatId,
                                  limit: inboxLimit,
                                });
                              }}
                              disabled={inboxLoadingMessages}
                              className="flex h-10 w-10 items-center justify-center rounded-full text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef] disabled:opacity-40"
                              title={t.inboxReloadMessages}
                            >
                              <RefreshCw className={`h-[18px] w-[18px] ${inboxLoadingMessages ? 'animate-spin' : ''}`} />
                            </button>
                          </div>
                        </div>

                        {/* Area Riwayat Pesan dengan Wallpaper Gelap WhatsApp Web */}
                        <div className="wa-chat-wallpaper wa-scroll relative min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-4 sm:px-10">
                          {inboxHasMore && (
                            <div className="flex justify-center pb-2">
                              <button
                                type="button"
                                onClick={handleLoadOlderMessages}
                                disabled={inboxLoadingMessages}
                                className="rounded-lg bg-[#182229] px-3.5 py-1.5 text-[12px] text-[#00a884] shadow hover:bg-[#202c33] disabled:opacity-50"
                              >
                                {inboxLoadingMessages
                                  ? t.inboxLoadingOlder
                                  : t.inboxLoadOlder}
                              </button>
                            </div>
                          )}

                          {inboxLoadingMessages && inboxMessages.length === 0 ? (
                            <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-3 text-center">
                              <Loader2 className="h-8 w-8 animate-spin text-[#00a884]" />
                              <p className="text-[13px] text-[#8696a0]">{t.inboxLoadingMessages}</p>
                            </div>
                          ) : inboxMessages.length === 0 ? (
                            <div className="flex justify-center py-8">
                              <span className="rounded-lg bg-[#182229] px-3 py-1.5 text-[12px] text-[#8696a0]">
                                {t.inboxNoHistory}
                              </span>
                            </div>
                          ) : (
                            groupedInboxItems.map((group, groupIdx) => {
                              const msg = group.msg;
                              const idx = group.lastIdx;
                              const albumMessages = group.albumMessages;
                              const isImageAlbum = albumMessages.length > 1;
                              const media = inboxMediaMap[msg.id];
                              const leadLoadedMsg = isImageAlbum
                                ? albumMessages.find((am) => Boolean(inboxMediaMap[am.id]?.dataUrl)) || msg
                                : msg;
                              const leadMedia = inboxMediaMap[leadLoadedMsg.id] || media;
                              const albumLoadedItems: PhotoPreviewItem[] = isImageAlbum
                                ? albumMessages
                                    .map((am) => {
                                      const mData = inboxMediaMap[am.id];
                                      if (!mData?.dataUrl) return null;
                                      return {
                                        url: mData.dataUrl,
                                        label: am.fromMe
                                          ? t.inboxYou
                                          : am.senderName || activeChatInfo.name,
                                        subtitle: am.body || formatMessageTime(am.timestamp),
                                        waLinkDigits:
                                          getValidDisplayPhoneDigits(am.chatId, am.senderPhone) ||
                                          getValidDisplayPhoneDigits(activeChatInfo.id, activeChatInfo.phoneDigits) ||
                                          undefined,
                                        allowDataImage: true,
                                      } as PhotoPreviewItem;
                                    })
                                    .filter((x): x is PhotoPreviewItem => x !== null)
                                : [];
                              const albumAnyLoading =
                                isImageAlbum &&
                                albumMessages.some((am) => Boolean(inboxMediaMap[am.id]?.loading));
                              const isCallLog = msg.type === 'call_log';
                              const isSticker = msg.type === 'sticker';
                              const isImageType = msg.hasMedia && (msg.type === 'image' || msg.type === 'sticker');
                              const isVideoType = msg.hasMedia && msg.type === 'video';
                              const isAudioType = msg.hasMedia && (msg.type === 'audio' || msg.type === 'ptt');
                              const isDocType = msg.hasMedia && msg.type === 'document';
                              const imgGalleryIndex = leadMedia?.dataUrl
                                ? activeChatPhotoGallery.findIndex((item) => item.url === leadMedia.dataUrl)
                                : -1;
                              const dateLabel = formatMessageDateLabel(msg.timestamp);
                              const prevDateLabel =
                                groupIdx > 0 ? formatMessageDateLabel(groupedInboxItems[groupIdx - 1].msg.timestamp) : '';
                              const showDateDivider = Boolean(dateLabel && dateLabel !== prevDateLabel);
                              const callInfo = msg.callInfo || {
                                isVideo: false,
                                isMissed: false,
                                isOutgoing: msg.fromMe,
                                durationSec: 0,
                              };
                              const callDuration = formatCallDuration(callInfo.durationSec);

                              const prevGroup = groupIdx > 0 ? groupedInboxItems[groupIdx - 1] : null;
                              const isFirstInSenderRun =
                                !prevGroup ||
                                showDateDivider ||
                                prevGroup.msg.fromMe !== msg.fromMe ||
                                (prevGroup.msg.senderPhone || '') !== (msg.senderPhone || '') ||
                                (prevGroup.msg.senderName || '') !== (msg.senderName || '');
                              const senderColorCls = getWaSenderColor(
                                msg.senderPhone || msg.senderName || msg.chatId,
                              );

                              return (
                                <div key={group.key} className={isFirstInSenderRun ? 'pt-1.5' : 'pt-0.5'}>
                                  {showDateDivider && (
                                    <div className="flex justify-center py-2">
                                      <span className="rounded-lg bg-[#182229] px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-[#8696a0] shadow-sm">
                                        {dateLabel}
                                      </span>
                                    </div>
                                  )}
                                  <div className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'}`}>
                                    <div
                                      className={`group relative max-w-[86%] rounded-lg px-2 py-1.5 text-[13.5px] leading-[19px] sm:max-w-[68%] ${
                                        isSticker && media?.dataUrl
                                          ? 'bg-transparent px-1 py-1 text-[#e9edef]'
                                          : msg.fromMe
                                            ? `${isFirstInSenderRun ? 'rounded-tr-none' : ''} bg-[#005c4b] text-[#e9edef] shadow-sm`
                                            : `${isFirstInSenderRun ? 'rounded-tl-none' : ''} bg-[#202c33] text-[#e9edef] shadow-sm`
                                      }`}
                                    >
                                      {/* Authentic WhatsApp Web bubble tail on first message of sender group */}
                                      {!isSticker && isFirstInSenderRun && !isCallLog && (
                                        <span
                                          aria-hidden="true"
                                          className={`pointer-events-none absolute top-0 h-3 w-2.5 ${
                                            msg.fromMe
                                              ? '-right-[7px] text-[#005c4b]'
                                              : '-left-[7px] text-[#202c33]'
                                          }`}
                                        >
                                          <svg viewBox="0 0 8 13" className="h-full w-full fill-current">
                                            {msg.fromMe ? (
                                              <path d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z" />
                                            ) : (
                                              <path d="M1.533 3.568L8 12.193V1H2.812C1.042 1 .474 2.156 1.533 3.568z" />
                                            )}
                                          </svg>
                                        </span>
                                      )}

                                      {!msg.fromMe && (msg.senderName || msg.senderPhone) && activeChatInfo.isGroup && isFirstInSenderRun && (
                                        <p className={`mb-0.5 text-[12px] font-semibold ${senderColorCls}`}>
                                          {msg.senderName || `+${msg.senderPhone}`}
                                        </p>
                                      )}

                                      {msg.quotedBody && (
                                        <div
                                          className={`mb-1.5 rounded border-l-4 px-2 py-1 text-[12px] text-[#d1d7db] ${
                                            msg.fromMe
                                              ? 'border-[#06cf9c] bg-[#025144]/70'
                                              : 'border-[#00a884] bg-[#1d282f]'
                                          }`}
                                        >
                                          {msg.quotedBody}
                                        </div>
                                      )}

                                      {/* Log Panggilan di Riwayat Chat */}
                                      {isCallLog && (
                                        <div className="flex items-center gap-3 rounded-lg bg-black/25 px-3 py-2">
                                          <div
                                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                                              callInfo.isMissed
                                                ? 'bg-[#f15c6d]/20 text-[#f15c6d]'
                                                : 'bg-[#00a884]/20 text-[#00a884]'
                                            }`}
                                          >
                                            {callInfo.isMissed ? (
                                              <PhoneMissed className="h-4.5 w-4.5" />
                                            ) : callInfo.isVideo ? (
                                              <Video className="h-4.5 w-4.5" />
                                            ) : callInfo.isOutgoing ? (
                                              <PhoneOutgoing className="h-4.5 w-4.5" />
                                            ) : (
                                              <PhoneIncoming className="h-4.5 w-4.5" />
                                            )}
                                          </div>
                                          <div className="min-w-0">
                                            <p
                                              className={`text-[13px] font-medium ${
                                                callInfo.isMissed ? 'text-[#f15c6d]' : 'text-[#e9edef]'
                                              }`}
                                            >
                                              {callInfo.isMissed
                                                ? callInfo.isVideo
                                                  ? t.inboxCallMissedVideo
                                                  : t.inboxCallMissedVoice
                                                : callInfo.isOutgoing
                                                  ? callInfo.isVideo
                                                    ? t.inboxCallOutgoingVideo
                                                    : t.inboxCallOutgoingVoice
                                                  : callInfo.isVideo
                                                    ? t.inboxCallIncomingVideo
                                                    : t.inboxCallIncomingVoice}
                                            </p>
                                            {callDuration && (
                                              <p className="text-[11px] text-[#aebac1] tabular-nums">
                                                {callDuration}
                                              </p>
                                            )}
                                          </div>
                                        </div>
                                      )}

                                      {/* Foto Tunggal / Grid Album 2x2 (4 kotak: <4 blur slot kosong, >4 overlay jumlah belum dibuka) / Stiker */}
                                      {isImageType && (
                                        <div className="mb-1">
                                          {isImageAlbum ? (() => {
                                            const totalCount = albumMessages.length;
                                            const unopenedCount = totalCount > 4 ? totalCount - 3 : 0;
                                            const slots = [0, 1, 2, 3];
                                            const fallbackBlurSrc =
                                              leadMedia?.dataUrl ||
                                              albumMessages
                                                .map((am) => getSafePreviewUrl(am.thumbnailUrl, true))
                                                .find(Boolean) ||
                                              null;
                                            const openAlbumAt = (slotIdx: number) => {
                                              albumMessages.forEach((am) => {
                                                if (!inboxMediaMap[am.id]?.dataUrl && !inboxMediaMap[am.id]?.loading) {
                                                  handleRequestMedia(am);
                                                }
                                              });
                                              if (albumLoadedItems.length > 0) {
                                                const clickedMsg = albumMessages[Math.min(slotIdx, albumMessages.length - 1)];
                                                const clickedUrl = clickedMsg ? inboxMediaMap[clickedMsg.id]?.dataUrl : undefined;
                                                const startIdx = clickedUrl
                                                  ? Math.max(0, albumLoadedItems.findIndex((it) => it.url === clickedUrl))
                                                  : 0;
                                                openPhotoPreview(albumLoadedItems, startIdx);
                                              }
                                            };

                                            return (
                                              <div className="space-y-1">
                                                <div className="grid w-[256px] max-w-full grid-cols-2 gap-[3px] overflow-hidden rounded-md bg-black/25 sm:w-[292px]">
                                                  {slots.map((slotIdx) => {
                                                    const slotMsg = albumMessages[slotIdx];
                                                    const isEmptyFiller = !slotMsg;
                                                    const slotMedia = slotMsg ? inboxMediaMap[slotMsg.id] : undefined;
                                                    const slotThumb = slotMsg ? getSafePreviewUrl(slotMsg.thumbnailUrl, true) : null;
                                                    const slotSrc = slotMedia?.dataUrl || slotThumb || (isEmptyFiller ? fallbackBlurSrc : null);
                                                    const showMoreOverlay = slotIdx === 3 && unopenedCount > 0;

                                                    if (isEmptyFiller) {
                                                      return (
                                                        <button
                                                          key={`slot-${slotIdx}`}
                                                          type="button"
                                                          onClick={() => openAlbumAt(0)}
                                                          aria-label={t.inboxAlbumPhotosCount(totalCount)}
                                                          className="relative aspect-square w-full overflow-hidden bg-[#182229]"
                                                        >
                                                          {slotSrc && (
                                                            <img
                                                              src={slotSrc}
                                                              alt=""
                                                              aria-hidden="true"
                                                              className="h-full w-full scale-110 object-cover blur-md opacity-55"
                                                            />
                                                          )}
                                                          <span className="absolute inset-0 bg-black/30 backdrop-blur-[6px]" />
                                                        </button>
                                                      );
                                                    }

                                                    return (
                                                      <button
                                                        key={slotMsg.id}
                                                        type="button"
                                                        onClick={() => openAlbumAt(slotIdx)}
                                                        title={
                                                          showMoreOverlay
                                                            ? t.inboxAlbumMoreUnopened(unopenedCount)
                                                            : t.inboxZoomPhoto
                                                        }
                                                        className="group/tile relative aspect-square w-full cursor-zoom-in overflow-hidden bg-[#182229]"
                                                      >
                                                        {slotSrc ? (
                                                          <img
                                                            src={slotSrc}
                                                            alt={slotMsg.body || t.inboxChatPhoto}
                                                            className={`h-full w-full object-cover transition duration-200 ${
                                                              showMoreOverlay
                                                                ? 'scale-105 blur-[3px] brightness-75'
                                                                : slotMedia?.dataUrl
                                                                  ? 'group-hover/tile:scale-105'
                                                                  : 'scale-105 blur-[2px] opacity-85'
                                                            }`}
                                                          />
                                                        ) : (
                                                          <div className="flex h-full w-full items-center justify-center bg-[#182229]">
                                                            {slotMedia?.loading ? (
                                                              <Loader2 className="h-5 w-5 animate-spin text-[#00a884]" />
                                                            ) : (
                                                              <ImageIcon className="h-6 w-6 text-[#8696a0]/60" />
                                                            )}
                                                          </div>
                                                        )}

                                                        {!slotMedia?.dataUrl && slotMedia?.loading && !showMoreOverlay && (
                                                          <span className="absolute inset-0 flex items-center justify-center bg-black/35">
                                                            <Loader2 className="h-5 w-5 animate-spin text-[#00a884]" />
                                                          </span>
                                                        )}

                                                        {showMoreOverlay && (
                                                          <span className="absolute inset-0 flex flex-col items-center justify-center bg-black/55 px-1.5 text-center backdrop-blur-[2px]">
                                                            <span className="text-2xl font-bold leading-none text-white drop-shadow tabular-nums">
                                                              +{unopenedCount}
                                                            </span>
                                                            <span className="mt-1 text-[10.5px] font-medium leading-tight text-white/95 drop-shadow">
                                                              {t.inboxAlbumMoreUnopened(unopenedCount)}
                                                            </span>
                                                          </span>
                                                        )}
                                                      </button>
                                                    );
                                                  })}
                                                </div>
                                                <div className="flex items-center justify-between px-0.5 text-[10.5px] text-[#ffffff99]">
                                                  <span className="inline-flex items-center gap-1 tabular-nums">
                                                    <ImageIcon className="h-3 w-3 text-[#00a884]" />
                                                    {t.inboxAlbumPhotosCount(totalCount)}
                                                    {unopenedCount > 0 ? ` • ${t.inboxAlbumMoreUnopened(unopenedCount)}` : ''}
                                                  </span>
                                                  {albumAnyLoading && <Loader2 className="h-3 w-3 animate-spin text-[#00a884]" />}
                                                </div>
                                              </div>
                                            );
                                          })() : leadMedia?.dataUrl ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                openPhotoPreview(
                                                  activeChatPhotoGallery.length > 0
                                                    ? activeChatPhotoGallery
                                                    : [
                                                        {
                                                          url: leadMedia.dataUrl as string,
                                                          label: msg.fromMe
                                                            ? t.inboxYou
                                                            : msg.senderName || activeChatInfo.name,
                                                          subtitle:
                                                            msg.body ||
                                                            (isSticker ? t.inboxSticker : formatMessageTime(msg.timestamp)),
                                                          waLinkDigits:
                                                            getValidDisplayPhoneDigits(msg.chatId, msg.senderPhone) ||
                                                            getValidDisplayPhoneDigits(activeChatInfo.id, activeChatInfo.phoneDigits) ||
                                                            undefined,
                                                          allowDataImage: true,
                                                        },
                                                      ],
                                                  imgGalleryIndex >= 0 ? imgGalleryIndex : 0,
                                                );
                                              }}
                                              className="relative block cursor-zoom-in overflow-hidden rounded-md"
                                              title={t.inboxZoomPhoto}
                                            >
                                              <img
                                                src={leadMedia.dataUrl}
                                                alt={msg.body || (isSticker ? t.inboxSticker : t.inboxChatPhoto)}
                                                className={
                                                  isSticker
                                                    ? 'h-36 w-36 bg-transparent object-contain drop-shadow-md'
                                                    : 'max-h-72 max-w-full rounded-md object-contain'
                                                }
                                              />
                                            </button>
                                          ) : leadMedia?.loading ? (
                                            <div className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/30 px-3 py-2 text-[12px] text-[#d1d7db]">
                                              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#00a884]" />
                                              <span>
                                                {isSticker ? t.inboxLoadingSticker : t.inboxLoadingPhoto}
                                              </span>
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => handleRequestMedia(msg)}
                                              className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-3 py-2 text-[12px] text-[#e9edef] hover:bg-black/35"
                                            >
                                              {isSticker ? (
                                                <Sticker className="h-3.5 w-3.5 text-[#00a884]" />
                                              ) : (
                                                <ImageIcon className="h-3.5 w-3.5 text-[#00a884]" />
                                              )}
                                              {isSticker
                                                ? media?.error
                                                  ? t.inboxReloadSticker
                                                  : t.inboxLoadSticker
                                                : media?.error
                                                  ? t.inboxReloadPhoto
                                                  : t.inboxLoadPhoto}
                                            </button>
                                          )}
                                          {media?.error && !isImageAlbum && (
                                            <p className="mt-1 text-[11px] text-red-300">{media.error}</p>
                                          )}
                                        </div>
                                      )}

                                      {/* Video — ukuran tetap 10x10 cm saat belum dimuat, mengunduh, maupun diputar */}
                                      {isVideoType && (() => {
                                        const safeThumb = getSafePreviewUrl(msg.thumbnailUrl, true);
                                        return (
                                          <div className="mb-1 space-y-1">
                                            <div className="wa-video-box relative shrink-0 overflow-hidden rounded-md border border-white/10 bg-black">
                                              {media?.dataUrl ? (
                                                <video
                                                  src={media.dataUrl}
                                                  poster={safeThumb || undefined}
                                                  controls
                                                  preload="metadata"
                                                  className="h-full w-full bg-black object-contain"
                                                />
                                              ) : (
                                                <>
                                                  {safeThumb ? (
                                                    <img
                                                      src={safeThumb}
                                                      alt={msg.body || t.inboxVideoPreviewHint}
                                                      className="h-full w-full object-cover opacity-80"
                                                    />
                                                  ) : (
                                                    <div className="flex h-full w-full items-center justify-center bg-[#111b21]">
                                                      <Film className="h-10 w-10 text-[#8696a0]/60" />
                                                    </div>
                                                  )}
                                                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 p-2 text-center">
                                                    {media?.loading ? (
                                                      <>
                                                        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/75 ring-1 ring-white/15">
                                                          <Loader2 className="h-6 w-6 animate-spin text-[#00a884]" />
                                                        </span>
                                                        <span className="rounded bg-black/75 px-2.5 py-1 text-xs leading-tight text-[#e9edef] border border-white/10">
                                                          {t.inboxDownloadingVideo}
                                                        </span>
                                                      </>
                                                    ) : (
                                                      <button
                                                        type="button"
                                                        onClick={() => handleRequestMedia(msg)}
                                                        className="flex h-full w-full flex-col items-center justify-center gap-2 transition hover:bg-black/25"
                                                        title={media?.error ? t.inboxReloadVideo : t.inboxLoadVideo}
                                                      >
                                                        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] shadow-lg">
                                                          <Play className="h-5 w-5 fill-current ml-0.5" />
                                                        </span>
                                                        <span className="rounded bg-black/75 px-2.5 py-1 text-xs font-medium leading-tight text-[#e9edef] border border-white/10">
                                                          {media?.error ? t.inboxReloadVideo : t.inboxLoadVideo}
                                                        </span>
                                                      </button>
                                                    )}
                                                  </div>
                                                </>
                                              )}
                                            </div>
                                            {media?.dataUrl && (
                                              <a
                                                href={media.dataUrl}
                                                download={media.filename || `video-${msg.timestamp}.mp4`}
                                                className="inline-flex items-center gap-1 text-[11px] text-[#53bdeb] hover:underline"
                                              >
                                                <Download className="h-3 w-3" />
                                                {t.inboxDownloadVideo}
                                              </a>
                                            )}
                                            {media?.error && (
                                              <p className="mt-1 text-[11px] text-red-300">{media.error}</p>
                                            )}
                                          </div>
                                        );
                                      })()}

                                      {/* Audio / Pesan Suara dengan Audiogram Interaktif ala WhatsApp Web */}
                                      {isAudioType && (
                                        <WhatsAppAudiogramPlayer
                                          messageId={msg.id}
                                          src={media?.dataUrl}
                                          loading={Boolean(media?.loading)}
                                          error={media?.error}
                                          isVoiceNote={msg.type === 'ptt'}
                                          fromMe={msg.fromMe}
                                          durationSec={msg.durationSec}
                                          waveform={msg.waveform}
                                          avatarUrl={msg.fromMe ? null : getSafeExternalUrl(activeChatInfo.profilePicUrl)}
                                          onRequestLoad={() => handleRequestMedia(msg)}
                                          loadingLabel={t.inboxLoadingAudio}
                                          playLabel={t.inboxPlayAudio}
                                        />
                                      )}

                                      {/* Dokumen */}
                                      {isDocType && (
                                        <div className="mb-1">
                                          {media?.dataUrl ? (
                                            <a
                                              href={media.dataUrl}
                                              download={media.filename || msg.filename || 'document'}
                                              className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-3 py-1.5 text-[12px] text-[#53bdeb] hover:bg-black/35"
                                            >
                                              <Download className="h-3.5 w-3.5" />
                                              {media.filename || msg.filename || t.inboxDownloadDoc}
                                            </a>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => handleRequestMedia(msg)}
                                              disabled={media?.loading}
                                              className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-3 py-1.5 text-[12px] text-[#e9edef] hover:bg-black/35 disabled:opacity-75"
                                            >
                                              {media?.loading ? (
                                                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#00a884]" />
                                              ) : (
                                                <Download className="h-3.5 w-3.5 shrink-0 text-[#00a884]" />
                                              )}
                                              {media?.loading
                                                ? t.inboxDownloadingDoc
                                                : msg.filename || t.inboxDownloadDoc}
                                            </button>
                                          )}
                                        </div>
                                      )}

                                      {!isCallLog && (() => {
                                        const detectedUrl = msg.linkPreview?.url || extractFirstUrlFromText(msg.body);
                                        if (!detectedUrl) return null;
                                        const cached = linkPreviewCache[detectedUrl];
                                        const lpTitle = msg.linkPreview?.title || cached?.title || null;
                                        const lpDesc = msg.linkPreview?.description || cached?.description || null;
                                        const lpDomain = msg.linkPreview?.domain || cached?.domain || (() => {
                                          try {
                                            return new URL(detectedUrl).hostname.replace(/^www\./i, '');
                                          } catch {
                                            return '';
                                          }
                                        })();
                                        const lpImg =
                                          getSafePreviewUrl(msg.linkPreview?.thumbnailUrl, true) ||
                                          getSafeExternalUrl(cached?.imageUrl || msg.linkPreview?.imageUrl);
                                        const safeHref = getSafeExternalUrl(detectedUrl);
                                        if (!safeHref) return null;
                                        return (
                                          <a
                                            href={safeHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={`mb-1.5 block overflow-hidden rounded-lg border border-black/20 transition hover:brightness-110 ${
                                              msg.fromMe ? 'bg-[#025144]/90' : 'bg-[#182229]/90'
                                            }`}
                                          >
                                            {lpImg && (
                                              <div className="max-h-44 w-full overflow-hidden bg-black/30">
                                                <img
                                                  src={lpImg}
                                                  alt={lpTitle || lpDomain || t.inboxOpenLink}
                                                  referrerPolicy="no-referrer"
                                                  className="h-full max-h-44 w-full object-cover"
                                                />
                                              </div>
                                            )}
                                            <div className="border-l-[3px] border-[#00a884] px-2.5 py-2 space-y-0.5">
                                              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#8696a0]">
                                                <Link2 className="h-3 w-3 shrink-0 text-[#00a884]" />
                                                <span className="truncate">{cached?.siteName || lpDomain || safeHref}</span>
                                              </div>
                                              {cached?.loading && !lpTitle ? (
                                                <div className="text-[12px] text-[#aebac1]">{t.inboxLinkPreviewLoading}</div>
                                              ) : (
                                                lpTitle && (
                                                  <div className="line-clamp-2 text-[13px] font-semibold leading-snug text-[#e9edef]">
                                                    {lpTitle}
                                                  </div>
                                                )
                                              )}
                                              {lpDesc && (
                                                <div className="line-clamp-2 text-[11.5px] leading-snug text-[#8696a0]">
                                                  {lpDesc}
                                                </div>
                                              )}
                                              <div className="truncate pt-0.5 text-[11px] text-[#53bdeb]">
                                                {safeHref}
                                              </div>
                                            </div>
                                          </a>
                                        );
                                      })()}

                                      {!isCallLog && (msg.body || msg.linkPreview?.url) && (
                                        <p className="whitespace-pre-wrap break-words">
                                          {renderTextWithClickableLinks(msg.body || msg.linkPreview?.url || '')}
                                        </p>
                                      )}

                                        <div
                                          className={`mt-0.5 flex flex-wrap items-center justify-end gap-2 text-[11px] text-[#ffffff99] ${
                                            isSticker && media?.dataUrl
                                              ? 'rounded-full bg-[#182229]/85 px-2 py-0.5'
                                              : ''
                                          }`}
                                        >
                                          {!isCallLog && (
                                            <button
                                              type="button"
                                              onClick={() => setInboxReplyTarget(msg)}
                                              className="inline-flex items-center gap-0.5 text-[#ffffff99] opacity-75 transition sm:opacity-0 sm:group-hover:opacity-100 hover:text-[#e9edef] focus:opacity-100"
                                              title={t.inboxReplyThis}
                                            >
                                              <Reply className="h-3 w-3" />
                                              {t.inboxReply}
                                            </button>
                                          )}
                                          {msg.fromMe && !isCallLog ? (
                                            <button
                                              type="button"
                                              onClick={() => handleOpenMessageInfo(msg)}
                                              title={buildAckTooltip(msg.ack ?? 1, msg.ackMeta)}
                                              className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[#ffffffb3] transition hover:bg-white/10 hover:text-[#e9edef] tabular-nums"
                                            >
                                              <span>{formatMessageTime(msg.timestamp)}</span>
                                              {renderAckIcon(msg.ack ?? 1, false, msg.ackMeta)}
                                              <Info className="h-2.5 w-2.5 opacity-60 sm:opacity-0 sm:group-hover:opacity-80" />
                                            </button>
                                          ) : (
                                            <span className="inline-flex items-center gap-0.5 tabular-nums">
                                              {formatMessageTime(msg.timestamp)}
                                            </span>
                                          )}
                                        </div>
                                        {msg.fromMe && !isCallLog && idx === inboxMessages.length - 1 && (msg.ackMeta?.readAt || msg.ackMeta?.deliveredAt) && (
                                          <button
                                            type="button"
                                            onClick={() => handleOpenMessageInfo(msg)}
                                            className="mt-0.5 block w-full text-right text-[10px] text-[#ffffff80] hover:text-[#e9edef] tabular-nums"
                                          >
                                            {msg.ackMeta?.readAt
                                              ? `${t.inboxReadAtLabel} ${formatClockOnly(msg.ackMeta.readAt, lang)}`
                                              : `${t.inboxDeliveredAtLabel} ${formatClockOnly(msg.ackMeta?.deliveredAt, lang)}`}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                            <div ref={inboxEndRef} />
                          </div>

                        {/* Bar Composer Balasan & Media (#202c33) */}
                        <form
                          onSubmit={handleSendInboxReply}
                          className="relative shrink-0 space-y-2 bg-[#202c33] px-3 py-2.5 sm:px-4"
                        >
                          <input
                            ref={attachImageInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              handleAttachFileSelect('image', e.target.files);
                              e.target.value = '';
                            }}
                          />
                          <input
                            ref={attachVideoInputRef}
                            type="file"
                            accept="video/*"
                            className="hidden"
                            onChange={(e) => {
                              handleAttachFileSelect('video', e.target.files);
                              e.target.value = '';
                            }}
                          />
                          <input
                            ref={attachAudioInputRef}
                            type="file"
                            accept="audio/*"
                            className="hidden"
                            onChange={(e) => {
                              handleAttachFileSelect('audio', e.target.files);
                              e.target.value = '';
                            }}
                          />
                          <input
                            ref={attachDocInputRef}
                            type="file"
                            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,.rar,.csv,*/*"
                            className="hidden"
                            onChange={(e) => {
                              handleAttachFileSelect('document', e.target.files);
                              e.target.value = '';
                            }}
                          />

                          {inboxReplyTarget && (
                            <div className="flex items-center justify-between gap-2 rounded-lg border-l-4 border-[#00a884] bg-[#182229] px-3 py-1.5 text-[12px] text-[#d1d7db]">
                              <span className="truncate">
                                {t.inboxReplyingTo}{' '}
                                <strong className="text-[#e9edef]">
                                  {inboxReplyTarget.body ||
                                    (inboxReplyTarget.hasMedia ? `[${inboxReplyTarget.type}]` : t.inboxMessageWord)}
                                </strong>
                              </span>
                              <button
                                type="button"
                                onClick={() => setInboxReplyTarget(null)}
                                className="shrink-0 text-[#8696a0] hover:text-[#e9edef]"
                                aria-label={t.inboxCancelQuote}
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          )}

                          {stagedAttachment && (
                            <div className="rounded-xl border border-[#2f3d45] bg-[#182229] p-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#00a884]">
                                  {t.inboxPreviewTitle}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setStagedAttachment(null)}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#8696a0] hover:bg-[#2a3942] hover:text-[#e9edef]"
                                  title={t.inboxCancelMedia}
                                  aria-label={t.inboxCancelMedia}
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                                {stagedAttachment.originalKind === 'image' && stagedAttachment.previewUrl ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPhotoPreview(
                                        [
                                          {
                                            url: stagedAttachment.previewUrl as string,
                                            label: stagedAttachment.filename,
                                            subtitle: `${(stagedAttachment.sizeBytes / 1024).toFixed(1)} KB`,
                                            allowDataImage: true,
                                          },
                                        ],
                                        0,
                                      )
                                    }
                                    title={t.inboxZoomPhoto}
                                    className="w-fit shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-[#2f3d45]"
                                  >
                                    <img
                                      src={stagedAttachment.previewUrl}
                                      alt={stagedAttachment.filename}
                                      className="max-h-36 max-w-[220px] object-contain"
                                    />
                                  </button>
                                ) : stagedAttachment.originalKind === 'video' && stagedAttachment.previewUrl ? (
                                  <video
                                    src={stagedAttachment.previewUrl}
                                    controls
                                    preload="metadata"
                                    className="max-h-40 max-w-full rounded-lg border border-[#2f3d45] bg-black sm:max-w-[240px]"
                                  />
                                ) : (stagedAttachment.originalKind === 'audio' || stagedAttachment.originalKind === 'voice') &&
                                  stagedAttachment.previewUrl ? (
                                  <audio
                                    src={stagedAttachment.previewUrl}
                                    controls
                                    className="h-10 max-w-full sm:max-w-[260px]"
                                  />
                                ) : (
                                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-[#00a884]/20 text-[#00a884]">
                                    <FileText className="h-6 w-6" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1 space-y-1.5">
                                  <p className="truncate text-[13px] font-medium text-[#e9edef]">
                                    {stagedAttachment.filename}
                                  </p>
                                  <p className="text-[11px] text-[#8696a0] tabular-nums">
                                    {(stagedAttachment.sizeBytes / 1024).toFixed(1)} KB · {stagedAttachment.mimetype}
                                  </p>
                                  {(stagedAttachment.originalKind === 'image' ||
                                    stagedAttachment.originalKind === 'video') && (
                                    <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-[#d1d7db] hover:text-[#e9edef]">
                                      <input
                                        type="checkbox"
                                        checked={stagedAttachment.kind === 'document'}
                                        onChange={(e) =>
                                          setStagedAttachment((prev) =>
                                            prev
                                              ? {
                                                  ...prev,
                                                  kind: e.target.checked ? 'document' : prev.originalKind,
                                                }
                                              : prev,
                                          )
                                        }
                                        className="h-3.5 w-3.5 rounded accent-[#00a884]"
                                      />
                                      <span>{t.inboxSendAsDocToggle}</span>
                                    </label>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}

                          {showAttachMenu && (
                            <div className="absolute bottom-[64px] left-4 z-20 flex w-56 flex-col rounded-xl border border-[#2f3d45] bg-[#233138] p-1.5 shadow-2xl">
                              <button
                                type="button"
                                onClick={() => attachImageInputRef.current?.click()}
                                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#e9edef] hover:bg-[#182229]"
                              >
                                <ImageIcon className="h-4 w-4 text-[#00a884]" />
                                {t.inboxAttachImage}
                              </button>
                              <button
                                type="button"
                                onClick={() => attachVideoInputRef.current?.click()}
                                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#e9edef] hover:bg-[#182229]"
                              >
                                <Film className="h-4 w-4 text-[#53bdeb]" />
                                {t.inboxAttachVideo}
                              </button>
                              <button
                                type="button"
                                onClick={() => attachAudioInputRef.current?.click()}
                                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#e9edef] hover:bg-[#182229]"
                              >
                                <Mic className="h-4 w-4 text-amber-400" />
                                {t.inboxAttachAudio}
                              </button>
                              <button
                                type="button"
                                onClick={() => attachDocInputRef.current?.click()}
                                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] text-[#e9edef] hover:bg-[#182229]"
                              >
                                <FileText className="h-4 w-4 text-purple-400" />
                                {t.inboxAttachDocument}
                              </button>
                            </div>
                          )}

                          {/* WhatsApp Web Authentic Emoji Picker Dropdown */}
                          {showEmojiPicker && (
                            <div
                              ref={emojiPickerRef}
                              className="absolute bottom-[64px] left-2 sm:left-4 z-40 flex w-[320px] sm:w-[380px] max-w-[calc(100vw-24px)] flex-col rounded-xl border border-[#2f3d45] bg-[#233138] p-2.5 shadow-2xl backdrop-blur"
                            >
                              {/* Emoji Search Bar */}
                              <div className="relative mb-2">
                                <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8696a0]" />
                                <input
                                  type="text"
                                  value={emojiSearchQuery}
                                  onChange={(e) => setEmojiSearchQuery(e.target.value)}
                                  placeholder={t.inboxSearchEmojiPlaceholder}
                                  className="w-full rounded-lg bg-[#111b21] py-1.5 pl-8 pr-7 text-xs text-[#e9edef] placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#00a884]"
                                />
                                {emojiSearchQuery && (
                                  <button
                                    type="button"
                                    onClick={() => setEmojiSearchQuery('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8696a0] hover:text-[#e9edef]"
                                    aria-label="Clear search"
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>

                              {/* WhatsApp Web 8 Category Tabs */}
                              {!emojiSearchQuery.trim() && (
                                <div className="mb-2 flex items-center justify-between border-b border-[#2a3942] pb-1.5 px-0.5">
                                  {EMOJI_CATEGORIES.map((cat) => {
                                    const isActive = emojiCategory === cat.id;
                                    return (
                                      <button
                                        key={cat.id}
                                        type="button"
                                        onClick={() => setEmojiCategory(cat.id)}
                                        className={`flex h-7 w-7 items-center justify-center rounded-md text-base transition-colors ${
                                          isActive
                                            ? 'bg-[#00a884]/20 border-b-2 border-[#00a884]'
                                            : 'hover:bg-[#111b21] opacity-70 hover:opacity-100'
                                        }`}
                                        title={t[cat.titleKey]}
                                        aria-label={t[cat.titleKey]}
                                      >
                                        <span className="leading-none">{cat.icon}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Section Title */}
                              <div className="mb-1 flex items-center justify-between px-1 text-[11px] font-semibold text-[#8696a0]">
                                <span>
                                  {filteredEmojis.isSearch
                                    ? `${filteredEmojis.list.length} hasil untuk "${emojiSearchQuery}"`
                                    : filteredEmojis.titleKey
                                    ? t[filteredEmojis.titleKey]
                                    : ''}
                                </span>
                              </div>

                              {/* Emoji Grid */}
                              <div className="custom-scrollbar max-h-56 min-h-[160px] overflow-y-auto pr-1">
                                {filteredEmojis.list.length === 0 ? (
                                  <div className="flex h-36 flex-col items-center justify-center gap-1 text-center text-xs text-[#8696a0]">
                                    <span>{t.inboxNoEmojiFound}</span>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-7 sm:grid-cols-8 gap-1">
                                    {filteredEmojis.list.map((item) => (
                                      <button
                                        key={item.char + item.name}
                                        type="button"
                                        onClick={() => handleInsertEmoji(item.char)}
                                        title={item.name}
                                        className="flex h-8 w-8 items-center justify-center rounded-lg text-xl transition-transform hover:scale-125 hover:bg-[#111b21] active:scale-95"
                                      >
                                        <span className="leading-none select-none">{item.char}</span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          )}

                          {isRecordingVoice ? (
                            <div className="flex items-center justify-between gap-3 rounded-lg bg-[#2a3942] px-3.5 py-2">
                              <div className="flex items-center gap-2.5">
                                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                                <span className="text-[13px] font-medium text-[#e9edef]">
                                  {t.inboxRecordingLabel}
                                </span>
                                <span className="text-[13px] font-semibold text-[#00a884] tabular-nums">
                                  {formatCallDuration(recordingSeconds) || '00:00'}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleStopVoiceRecording(true)}
                                  className="rounded-full p-2 text-red-400 hover:bg-[#182229]"
                                  title={t.inboxCancelRecord}
                                  aria-label={t.inboxCancelRecord}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleStopVoiceRecording(false)}
                                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] hover:bg-[#06cf9c]"
                                  title={t.inboxStopRecord}
                                  aria-label={t.inboxStopRecord}
                                >
                                  <Check className="h-4.5 w-4.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-end gap-1.5 sm:gap-2">
                              {/* Emoji Picker Button */}
                              <button
                                ref={emojiButtonRef}
                                type="button"
                                onClick={() => {
                                  setShowEmojiPicker((v) => !v);
                                  setShowAttachMenu(false);
                                }}
                                disabled={inboxSendingReply || !isSocketConnected || !isWhatsAppReady}
                                className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full transition ${
                                  showEmojiPicker
                                    ? 'bg-[#2a3942] text-[#00a884]'
                                    : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                                } disabled:opacity-40`}
                                title={t.inboxEmojiTitle}
                                aria-label={t.inboxEmojiTitle}
                              >
                                <Smile className="h-5 w-5" />
                              </button>

                              {/* Attachment Toggle Button */}
                              <button
                                type="button"
                                onClick={() => {
                                  setShowAttachMenu((v) => !v);
                                  setShowEmojiPicker(false);
                                }}
                                disabled={inboxSendingReply || !isSocketConnected || !isWhatsAppReady}
                                className={`flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full transition ${
                                  showAttachMenu
                                    ? 'bg-[#2a3942] text-[#00a884]'
                                    : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                                } disabled:opacity-40`}
                                title={t.inboxAttachTitle}
                                aria-label={t.inboxAttachTitle}
                              >
                                <Paperclip className="h-5 w-5" />
                              </button>

                              <textarea
                                ref={inboxReplyInputRef}
                                rows={1}
                                value={inboxReplyText}
                                onChange={(e) => setInboxReplyText(e.target.value)}
                                onPaste={handleComposerPaste}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    handleSendInboxReply();
                                  }
                                }}
                                placeholder={
                                  stagedAttachment ? t.inboxCaptionPlaceholder : t.inboxTypeMessage
                                }
                                className="max-h-28 min-h-[42px] flex-1 resize-none rounded-lg bg-[#2a3942] px-3.5 py-2.5 text-[14px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#00a884]"
                              />
                              <button
                                type="button"
                                onClick={handleStartVoiceRecording}
                                disabled={inboxSendingReply || !isSocketConnected || !isWhatsAppReady}
                                className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#00a884] disabled:opacity-40"
                                title={t.inboxRecordVoice}
                                aria-label={t.inboxRecordVoice}
                              >
                                <Mic className="h-5 w-5" />
                              </button>
                              <button
                                type="submit"
                                disabled={
                                  inboxSendingReply ||
                                  (!inboxReplyText.trim() && !stagedAttachment) ||
                                  !isSocketConnected ||
                                  !isWhatsAppReady
                                }
                                className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21] transition hover:bg-[#06cf9c] disabled:opacity-40"
                                title={stagedAttachment ? t.inboxSendMedia : t.inboxSendMessage}
                                aria-label={stagedAttachment ? t.inboxSendMedia : t.inboxSendMessage}
                              >
                                {inboxSendingReply ? (
                                  <Loader2 className="h-4.5 w-4.5 animate-spin" />
                                ) : (
                                  <Send className="h-4.5 w-4.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </form>
                      </>
                    )}
                  </section>
                </div>
              </div>
            </div>
          ) : activePage === 'sessions' ? (
            /* Halaman Multi Sesi WhatsApp (Maks. 6 Sesi + Auto Failover) */
            <div className="space-y-5">
              <section className="matrix-panel rounded-xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col gap-3.5">
                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-stretch sm:items-center gap-2">
                    <span className="inline-flex items-center justify-center rounded-lg border border-[#1e5c31] bg-[#040c06] px-3 py-2 text-center text-[11px] font-semibold text-[#86efac] tabular-nums">
                      {sessions.filter((s) => s.isReady).length} / 6 {t.sessionConnectedBadge}
                    </span>
                    <button
                      type="button"
                      disabled={!isSocketConnected || pingRefreshing}
                      onClick={handleRefreshSessionsPing}
                      title="Ukur ulang ping koneksi setiap sesi ke 8.8.8.8"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66] disabled:opacity-40"
                    >
                      <Wifi className={`h-3.5 w-3.5 shrink-0 ${pingRefreshing ? 'animate-pulse text-[#00ff66]' : ''}`} />
                      <span className="truncate">Cek Ping 8.8.8.8</span>
                    </button>
                    <button
                      type="button"
                      disabled={!isSocketConnected}
                      onClick={() => socketRef.current?.emit('get_sessions')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66] disabled:opacity-40"
                    >
                      <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{t.refreshQr}</span>
                    </button>
                    <button
                      type="button"
                      disabled={
                        contactsExportLoading ||
                        !isSocketConnected ||
                        (!isWhatsAppReady && !sessions.some((s) => s.isReady))
                      }
                      onClick={handleExportSavedContacts}
                      title="Unduh semua nomor kontak yang tersimpan di HP sebagai file .txt"
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs font-semibold text-[#00ff66] transition-colors hover:border-[#00ff66] hover:bg-[#0d2814] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {contactsExportLoading ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Users className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span className="truncate">
                        {contactsExportLoading ? 'Mengambil kontak...' : 'Ambil Kontak HP (.txt)'}
                      </span>
                    </button>
                  </div>
                  <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-lg font-bold text-[#00ff66]">
                      <Layers className="h-5 w-5 shrink-0" />
                      <span>{t.sessionsTitle}</span>
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#6ee7a0]/85 max-w-3xl">
                      {t.sessionsSubtitle}
                    </p>
                  </div>
                </div>
                <div className="rounded-lg border border-[#1a522b] bg-[#040c06] px-3.5 py-2.5 text-[11px] text-[#a7f3d0]/85 flex flex-wrap items-center justify-between gap-2">
                  <span>{t.sessionAutoFailoverNote}</span>
                  <span className="text-[#00ff66] font-semibold">{t.sessionMaxHint}</span>
                </div>
                {sessionsNotice && (
                  <div className={`rounded-lg border px-3.5 py-2.5 text-xs ${noticeClasses(sessionsNotice.type)}`}>
                    {sessionsNotice.text}
                  </div>
                )}
              </section>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {(sessions.length > 0
                  ? sessions
                  : ([1, 2, 3, 4, 5, 6].map((n): SessionSnapshot => ({
                      id: `session-${n}`,
                      slot: n,
                      label: t.sessionSlotLabel(n),
                      phoneDigits: null,
                      pushname: null,
                      everConnected: false,
                      lastConnectedAt: null,
                      lastDisconnectedAt: null,
                      lastDisconnectReason: null,
                      status: 'idle' as SessionStatus,
                      isReady: false,
                      isInitializing: false,
                      isActive: n === 1,
                      hasSavedAuth: false,
                      qrCodeUrl: null,
                      pairingCode: null,
                      pairingPhone: null,
                      pairingRequestedAt: null,
                      pairingLoading: false,
                      latencyMs: null,
                      pingCheckedAt: null,
                    })))
                ).map((s) => {
                  const statusInfo = getSessionStatusInfo(s);
                  const pingInfo = getPingBadgeInfo(s);
                  const isActive = s.id === activeSessionId || s.isActive;
                  const tab = sessionLinkTab[s.id] || 'qr';
                  const isEditing = sessionEditingId === s.id;
                  const pairPhoneVal = sessionPairPhones[s.id] ?? s.pairingPhone ?? '';
                  const pairLoadingVal = Boolean(sessionPairLoading[s.id]);
                  const pairErrVal = sessionPairError[s.id] || '';
                  const lastConnStr = s.lastConnectedAt
                    ? new Date(s.lastConnectedAt).toLocaleString(lang === 'en' ? 'en-US' : 'id-ID', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : null;

                  return (
                    <article
                      key={s.id}
                      className={`matrix-panel flex flex-col gap-4 rounded-xl p-4 sm:p-5 transition-colors ${
                        isActive ? '!border-[#00ff66] shadow-[0_0_24px_rgba(0,255,102,0.12)]' : ''
                      }`}
                    >
                      {/* Header Kartu Sesi */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#6ee7a0]/70 tabular-nums">
                              #{s.slot}
                            </span>
                            {isActive && (
                              <span className="rounded-md bg-[#00ff66] px-1.5 py-0.5 text-[10px] font-bold text-[#031207]">
                                {t.sessionActiveBadge}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${statusInfo.badge}`}
                            >
                              <span className={`h-1.5 w-1.5 rounded-full ${statusInfo.dot}`} />
                              {statusInfo.label}
                            </span>
                            <span
                              className={`ml-auto inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold tabular-nums ${pingInfo.tone}`}
                              title={pingInfo.title}
                            >
                              <Wifi className="h-3 w-3" />
                              8.8.8.8: {pingInfo.text}
                            </span>
                          </div>

                          {isEditing ? (
                            <div className="flex items-center gap-1.5 pt-1">
                              <input
                                type="text"
                                value={sessionLabelDraft}
                                onChange={(e) => setSessionLabelDraft(e.target.value)}
                                placeholder={t.sessionRenamePlaceholder}
                                maxLength={40}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveSessionLabel(s.id);
                                  if (e.key === 'Escape') setSessionEditingId(null);
                                }}
                                className="matrix-input min-w-0 flex-1 rounded-md px-2 py-1 text-xs font-semibold"
                              />
                              <button
                                type="button"
                                onClick={() => handleSaveSessionLabel(s.id)}
                                className="rounded-md bg-[#00ff66] px-2.5 py-1 text-[11px] font-bold text-[#031207]"
                              >
                                {t.sessionSaveNameBtn}
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <h3 className="truncate text-sm font-bold text-[#ecfdf5]">{s.label}</h3>
                              <button
                                type="button"
                                title={t.sessionRenameBtn}
                                disabled={!isSocketConnected}
                                onClick={() => {
                                  setSessionEditingId(s.id);
                                  setSessionLabelDraft(s.label);
                                }}
                                className="rounded p-1 text-[#6ee7a0]/70 hover:bg-[#0d2814] hover:text-[#00ff66] disabled:opacity-40"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            </div>
                          )}

                          <div className="text-xs text-[#86efac] tabular-nums">
                            {s.phoneDigits ? `+${s.phoneDigits}` : t.sessionNoNumber}
                            {s.pushname ? ` · ${s.pushname}` : ''}
                          </div>
                          {lastConnStr && (
                            <div className="text-[10.5px] text-[#6ee7a0]/65">
                              {t.sessionLastConnectedLabel}: {lastConnStr}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Lokasi IP, Bendera & Status Proxy/Direct + Bandwidth Sesi */}
                      {(() => {
                        const flag = countryCodeToFlag(s.ipInfo?.countryCode);
                        const proxyEnabled = Boolean(s.proxyConfig?.enabled);
                        const isCheckingIp = Boolean(ipCheckingMap[s.id]);
                        const proxyOpen = Boolean(proxyOpenMap[s.id]);
                        const draft = getProxyDraft(s);
                        const locationParts = [s.ipInfo?.city, s.ipInfo?.countryName || s.ipInfo?.countryCode]
                          .filter(Boolean)
                          .join(', ');
                        const rxTotal = s.bandwidth?.rxBytes || 0;
                        const txTotal = s.bandwidth?.txBytes || 0;
                        const rxRate = s.bandwidth?.rxBps || 0;
                        const txRate = s.bandwidth?.txBps || 0;

                        return (
                          <div className="rounded-lg border border-[#184a27] bg-[#040c06] p-3 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="text-lg leading-none"
                                  title={s.ipInfo?.countryName || t.sessionIpUnknown}
                                >
                                  {flag}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                        proxyEnabled
                                          ? 'border border-cyan-400/50 bg-cyan-950/60 text-cyan-200'
                                          : 'border border-zinc-600/50 bg-zinc-900/70 text-zinc-300'
                                      }`}
                                    >
                                      <Shield className="h-2.5 w-2.5" />
                                      {proxyEnabled
                                        ? `${t.sessionProxyActiveBadge} · ${s.proxyConfig?.protocol}`
                                        : t.sessionDirectBadge}
                                    </span>
                                    {s.ipInfo?.publicIp && (
                                      <span className="font-mono text-[10.5px] font-semibold text-[#ecfdf5] tabular-nums">
                                        {s.ipInfo.publicIp}
                                      </span>
                                    )}
                                  </div>
                                  <div className="mt-0.5 truncate text-[10.5px] text-[#86efac]/80">
                                    {locationParts
                                      ? `${locationParts}${s.ipInfo?.isp ? ` · ${s.ipInfo.isp}` : ''}`
                                      : s.ipInfo?.error || t.sessionIpUnknown}
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={!isSocketConnected || isCheckingIp}
                                  onClick={() => handleCheckSessionIp(s.id)}
                                  className="inline-flex items-center gap-1 rounded-md border border-[#1e5c31] bg-[#081a0c] px-2 py-1 text-[10.5px] font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66] disabled:opacity-45"
                                >
                                  <Globe className={`h-3 w-3 ${isCheckingIp ? 'animate-spin text-[#00ff66]' : ''}`} />
                                  {isCheckingIp ? t.sessionCheckingIp : t.sessionCheckIpBtn}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setProxyOpenMap((prev) => ({ ...prev, [s.id]: !prev[s.id] }))
                                  }
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                                    proxyOpen
                                      ? 'border-[#00ff66] bg-[#0d2814] text-[#00ff66]'
                                      : 'border-[#1e5c31] bg-[#081a0c] text-[#a7f3d0] hover:border-[#00ff66]'
                                  }`}
                                >
                                  <Network className="h-3 w-3" />
                                  Proxy
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 border-t border-[#103018] pt-1.5 text-[10.5px] text-[#6ee7a0]/80 tabular-nums">
                              <span className="inline-flex items-center gap-1">
                                <ArrowUpDown className="h-3 w-3 text-[#00ff66]" />
                                {t.sessionBandwidthLabel}:
                              </span>
                              <span className="font-mono">
                                ↓ {formatBytesShort(rxTotal)} · ↑ {formatBytesShort(txTotal)}
                                {(rxRate > 0 || txRate > 0) && (
                                  <span className="ml-1.5 text-[#00ff66]">
                                    ({formatRateShort(rxRate + txRate)})
                                  </span>
                                )}
                              </span>
                            </div>

                            {proxyOpen && (
                              <div className="space-y-2 border-t border-[#184a27] pt-2.5">
                                <div className="text-[11px] font-bold text-[#00ff66]">
                                  {t.sessionProxyTitle}
                                </div>
                                <div className="grid grid-cols-3 gap-1.5">
                                  <select
                                    value={draft.protocol}
                                    onChange={(e) =>
                                      setProxyDraftMap((prev) => ({
                                        ...prev,
                                        [s.id]: { ...draft, protocol: e.target.value as ProxyProtocol },
                                      }))
                                    }
                                    className="matrix-input col-span-1 rounded-md px-2 py-1.5 text-[11px] font-semibold"
                                  >
                                    <option value="direct">{t.sessionProxyDirect}</option>
                                    <option value="socks5">SOCKS5</option>
                                    <option value="socks4">SOCKS4</option>
                                    <option value="http">HTTP</option>
                                    <option value="https">HTTPS</option>
                                  </select>
                                  <input
                                    type="text"
                                    disabled={draft.protocol === 'direct'}
                                    value={draft.host}
                                    onChange={(e) =>
                                      setProxyDraftMap((prev) => ({
                                        ...prev,
                                        [s.id]: { ...draft, host: e.target.value },
                                      }))
                                    }
                                    placeholder={t.sessionProxyHostPlaceholder}
                                    className="matrix-input col-span-1 rounded-md px-2 py-1.5 text-[11px] disabled:opacity-45"
                                  />
                                  <input
                                    type="number"
                                    min={1}
                                    max={65535}
                                    disabled={draft.protocol === 'direct'}
                                    value={draft.port}
                                    onChange={(e) =>
                                      setProxyDraftMap((prev) => ({
                                        ...prev,
                                        [s.id]: { ...draft, port: e.target.value },
                                      }))
                                    }
                                    placeholder={t.sessionProxyPortPlaceholder}
                                    className="matrix-input col-span-1 rounded-md px-2 py-1.5 text-[11px] tabular-nums disabled:opacity-45"
                                  />
                                </div>
                                {draft.protocol !== 'direct' && (
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <input
                                      type="text"
                                      value={draft.username}
                                      onChange={(e) =>
                                        setProxyDraftMap((prev) => ({
                                          ...prev,
                                          [s.id]: { ...draft, username: e.target.value },
                                        }))
                                      }
                                      placeholder={t.sessionProxyUserPlaceholder}
                                      className="matrix-input rounded-md px-2 py-1.5 text-[11px]"
                                    />
                                    <input
                                      type="password"
                                      value={draft.password}
                                      onChange={(e) =>
                                        setProxyDraftMap((prev) => ({
                                          ...prev,
                                          [s.id]: { ...draft, password: e.target.value },
                                        }))
                                      }
                                      placeholder={
                                        s.proxyConfig?.hasPassword
                                          ? '•••••• (kosongkan jika tetap)'
                                          : t.sessionProxyPassPlaceholder
                                      }
                                      className="matrix-input rounded-md px-2 py-1.5 text-[11px]"
                                    />
                                  </div>
                                )}
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    disabled={!isSocketConnected}
                                    onClick={() => handleSaveSessionProxy(s, true)}
                                    className="flex-1 rounded-md bg-[#00ff66] px-2.5 py-1.5 text-[11px] font-bold text-[#031207] hover:bg-[#34ff85] disabled:opacity-40"
                                  >
                                    {t.sessionProxySaveConnect}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!isSocketConnected}
                                    onClick={() => handleSaveSessionProxy(s, false)}
                                    className="rounded-md border border-[#1e5c31] bg-[#081a0c] px-2.5 py-1.5 text-[11px] font-semibold text-[#86efac] hover:border-[#00ff66]"
                                  >
                                    {t.sessionProxySaveOnly}
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Live Proses Menautkan / Autentikasi (tampil di kedua tab QR & Nomor HP) */}
                      {!s.isReady &&
                        (s.isInitializing ||
                          s.hasAuthenticated ||
                          pairLoadingVal ||
                          (s.authStage && s.authStage !== 'idle' && s.authStage !== 'ready')) && (() => {
                          const stage = pairLoadingVal ? 'pairing_requesting' : s.authStage || (s.isInitializing ? 'starting' : 'idle');
                          const stageLabel =
                            stage === 'authenticated'
                              ? t.sessionAuthStageAuthenticated
                              : stage === 'syncing'
                                ? t.sessionAuthStageSyncing
                                : stage === 'loading_wa'
                                  ? t.sessionAuthStageLoadingWa
                                  : stage === 'qr_ready'
                                    ? t.sessionAuthStageQrReady
                                    : stage === 'pairing_requesting'
                                      ? t.sessionAuthStagePairingReq
                                      : stage === 'pairing_code_ready'
                                        ? t.sessionAuthStagePairingReady
                                        : stage === 'reconnecting'
                                          ? t.sessionAuthStageReconnecting
                                          : stage === 'error'
                                            ? t.sessionAuthStageError
                                            : t.sessionAuthStageStarting;
                          const isErrStage = stage === 'error';
                          const isReadyHintStage = stage === 'qr_ready' || stage === 'pairing_code_ready';
                          const isSyncOrAuth = stage === 'syncing' || stage === 'authenticated';
                          const pctVal =
                            typeof s.authProgress === 'number' && Number.isFinite(s.authProgress)
                              ? Math.min(100, Math.max(0, Math.round(s.authProgress)))
                              : null;
                          const boxCls = isErrStage
                            ? 'border-red-500/45 bg-red-950/35 text-red-200'
                            : isReadyHintStage
                              ? 'border-amber-400/45 bg-amber-950/30 text-amber-100'
                              : isSyncOrAuth
                                ? 'border-[#00ff66]/50 bg-[#052611]/75 text-[#d1fae5]'
                                : 'border-[#1d5b30] bg-[#06180a] text-[#a7f3d0]';
                          return (
                            <div className={`rounded-lg border px-3 py-2.5 space-y-1.5 ${boxCls}`}>
                              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                                <span className="inline-flex min-w-0 items-center gap-1.5">
                                  {isErrStage ? (
                                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-400" />
                                  ) : isReadyHintStage ? (
                                    <QrCode className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                                  ) : (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#00ff66]" />
                                  )}
                                  <span className="truncate">{stageLabel}</span>
                                </span>
                                {pctVal !== null && (
                                  <span className="shrink-0 font-mono text-[10.5px] font-bold tabular-nums text-[#00ff66]">
                                    {pctVal}%
                                  </span>
                                )}
                              </div>
                              {s.authMessage && (
                                <p className="text-[10.5px] leading-snug opacity-85">{s.authMessage}</p>
                              )}
                              {!isErrStage && !isReadyHintStage && (
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/35">
                                  <div
                                    className={`h-full rounded-full bg-[#00ff66] transition-all duration-300 ${
                                      pctVal === null ? 'w-2/3 progress-bar-animated' : ''
                                    }`}
                                    style={pctVal !== null ? { width: `${Math.max(6, pctVal)}%` } : undefined}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })()}

                      {/* Panel Autentikasi QR / Nomor HP untuk sesi yang belum ready */}
                      {!s.isReady ? (
                        <div className="rounded-lg border border-[#184a27] bg-[#040c06] p-3 space-y-3">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSessionLinkTab((prev) => ({ ...prev, [s.id]: 'qr' }))}
                              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                tab === 'qr'
                                  ? 'bg-[#00ff66] text-[#031207]'
                                  : 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                              }`}
                            >
                              <QrCode className="h-3 w-3" />
                              {t.sessionQrTab}
                            </button>
                            <button
                              type="button"
                              onClick={() => setSessionLinkTab((prev) => ({ ...prev, [s.id]: 'phone' }))}
                              className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                                tab === 'phone'
                                  ? 'bg-[#00ff66] text-[#031207]'
                                  : 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                              }`}
                            >
                              <Smartphone className="h-3 w-3" />
                              {t.sessionPairingTab}
                            </button>
                          </div>

                          {tab === 'qr' ? (
                            <div className="flex flex-col items-center justify-center gap-2 py-1">
                              {s.qrCodeUrl ? (
                                <>
                                  {s.everConnected && (
                                    <p className="w-full rounded-md border border-amber-500/40 bg-amber-950/40 px-2.5 py-1.5 text-center text-[10.5px] leading-snug text-amber-200">
                                      {t.sessionEverConnectedQrHint}
                                    </p>
                                  )}
                                  <img
                                    src={s.qrCodeUrl}
                                    alt={`QR ${s.label}`}
                                    className="h-44 w-44 rounded-lg bg-white p-1.5 shadow"
                                  />
                                </>
                              ) : s.isInitializing ? (
                                <div className="flex h-36 w-full flex-col items-center justify-center gap-2 text-center text-[11px] text-[#86efac]">
                                  <Loader2 className="h-6 w-6 animate-spin text-[#00ff66]" />
                                  <span>{t.sessionConnectingBadge}...</span>
                                </div>
                              ) : (
                                <div className="flex h-28 w-full flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#1e5c31] px-3 text-center text-[11px] text-[#6ee7a0]/75">
                                  <QrCode className="h-6 w-6 text-[#6ee7a0]/50" />
                                  <span>{t.sessionWaitingQrHint}</span>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <input
                                type="tel"
                                value={pairPhoneVal}
                                disabled={pairLoadingVal}
                                onChange={(e) =>
                                  setSessionPairPhones((prev) => ({ ...prev, [s.id]: e.target.value }))
                                }
                                placeholder={t.pairingPhonePlaceholder}
                                className="matrix-input w-full rounded-md px-2.5 py-2 text-xs tabular-nums"
                              />
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  disabled={!isSocketConnected || pairLoadingVal || engineAvailable === false}
                                  onClick={() => handleRequestSessionPairing(s.id, false)}
                                  className="flex-1 min-w-[125px] inline-flex items-center justify-center gap-1.5 rounded-md bg-[#00ff66] px-2.5 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:opacity-40"
                                >
                                  {pairLoadingVal ? (
                                    <>
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      {t.pairingGettingCode}
                                    </>
                                  ) : (
                                    t.pairingGetCode
                                  )}
                                </button>
                                {(pairPhoneVal.replace(/[^0-9]/g, '').length >= 7 || Boolean(s.pairingCode)) && (
                                  <button
                                    type="button"
                                    disabled={!isSocketConnected || pairLoadingVal || engineAvailable === false}
                                    onClick={() => handleRequestSessionPairing(s.id, true)}
                                    className={`inline-flex items-center justify-center gap-1 rounded-md border px-2.5 py-2 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                                      s.pairingRequestedAt && pairingClockNow - s.pairingRequestedAt >= 300000
                                        ? 'border-amber-400 bg-amber-950/70 text-amber-200 hover:bg-amber-900/70'
                                        : 'border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                                    }`}
                                  >
                                    <RefreshCw className={`h-3 w-3 ${pairLoadingVal ? 'animate-spin' : ''}`} />
                                    {pairLoadingVal ? t.pairingRefreshingCode : t.pairingRefreshCode}
                                  </button>
                                )}
                              </div>
                              {s.pairingRequestedAt && pairingClockNow - s.pairingRequestedAt >= 300000 && (
                                <p className="rounded border border-amber-500/40 bg-amber-950/45 px-2 py-1 text-[10.5px] leading-snug text-amber-200">
                                  {t.pairingOver5MinHint}
                                </p>
                              )}
                              {pairErrVal && (
                                <p className="text-[11px] text-red-400">{pairErrVal}</p>
                              )}
                              {s.pairingCode && (
                                <div className="rounded-md border border-[#00ff66]/50 bg-[#07180b] p-2.5 text-center space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#a7f3d0]">
                                    <span>{t.pairingCodeLabel}</span>
                                    {s.pairingRequestedAt && (
                                      <span className="font-mono tabular-nums text-[#6ee7a0]/80">
                                        {t.pairingTimerLabel(Math.max(0, Math.floor((pairingClockNow - s.pairingRequestedAt) / 1000)))}
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => copyText(`pair-${s.id}`, s.pairingCode || '')}
                                    className="font-mono text-lg font-extrabold tracking-[0.18em] text-[#00ff66] hover:underline"
                                  >
                                    {s.pairingCode.length === 8 && !s.pairingCode.includes('-')
                                      ? `${s.pairingCode.slice(0, 4)}-${s.pairingCode.slice(4)}`
                                      : s.pairingCode}
                                  </button>
                                  <div className="text-[10px] text-[#6ee7a0]/75">
                                    {copiedKey === `pair-${s.id}` ? t.copied : t.copy}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between rounded-lg border border-[#00ff66]/35 bg-[#06180a] px-3 py-3 text-xs text-[#a7f3d0]">
                          <span className="inline-flex items-center gap-2 font-semibold text-[#00ff66]">
                            <Check className="h-4 w-4" />
                            {t.qrConnected}
                          </span>
                          <span className="text-[11px] tabular-nums">
                            {s.phoneDigits ? `+${s.phoneDigits}` : s.pushname || 'WhatsApp'}
                          </span>
                        </div>
                      )}

                      {/* Tombol Aksi Sesi */}
                      <div className="mt-auto flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={isActive || !isSocketConnected}
                          onClick={() => handleSwitchSession(s.id, true)}
                          className={`flex-1 min-w-[120px] inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-colors ${
                            isActive
                              ? 'border border-[#00ff66]/40 bg-[#0d2814] text-[#00ff66] cursor-default'
                              : 'bg-[#00ff66] text-[#031207] hover:bg-[#34ff85] disabled:opacity-40'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                          {isActive ? t.sessionActiveNowLabel : t.sessionSwitchBtn}
                        </button>

                        {!s.isReady && (
                          <button
                            type="button"
                            disabled={!isSocketConnected || engineAvailable === false}
                            onClick={() => handleStartSession(s.id, s.status === 'qr' || s.status === 'disconnected')}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-2 text-xs font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66] disabled:opacity-40"
                          >
                            <Power className="h-3.5 w-3.5" />
                            {s.status === 'qr'
                              ? t.sessionRefreshQr
                              : s.hasSavedAuth || s.status === 'disconnected'
                                ? t.sessionReconnectBtn
                                : t.sessionConnectBtn}
                          </button>
                        )}

                        {!s.isReady && (
                          <a
                            href={getExternalAuthUrl(s.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              if (isSocketConnected && engineAvailable !== false && !s.isReady && !s.isInitializing && !s.qrCodeUrl) {
                                handleStartSession(s.id, false);
                              }
                            }}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#00a884]/70 bg-[#04231c] px-3 py-2 text-xs font-semibold text-[#6ee7b7] transition-colors hover:border-[#00ff66] hover:bg-[#063228] hover:text-[#ecfdf5]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Autentikasi Eksternal
                          </a>
                        )}

                        {s.isReady && (
                          <button
                            type="button"
                            disabled={!isSocketConnected}
                            onClick={() =>
                              openConfirm(
                                t.sessionLogoutTitle,
                                t.sessionLogoutDesc(s.label),
                                t.sessionLogoutBtn,
                                () => socketRef.current?.emit('logout_session', { sessionId: s.id }),
                                true,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-950/50 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-900/60 disabled:opacity-40"
                          >
                            <LogOut className="h-3.5 w-3.5" />
                            {t.sessionLogoutBtn}
                          </button>
                        )}

                        {(s.hasSavedAuth || s.everConnected || s.qrCodeUrl || s.isReady) && (
                          <button
                            type="button"
                            disabled={!isSocketConnected}
                            title={t.sessionDeleteBtn}
                            onClick={() =>
                              openConfirm(
                                t.sessionDeleteTitle,
                                t.sessionDeleteDesc(s.label),
                                t.sessionDeleteBtn,
                                () => socketRef.current?.emit('delete_session', { sessionId: s.id }),
                                true,
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-950/50 px-2.5 py-2 text-xs font-semibold text-red-200 hover:bg-red-900/60 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Halaman Terpisah: Kode Perbaikan & Monitoring Hardware */
            <div className="space-y-6">
              {/* Monitoring Real-Time CPU, Memory, VGA/GPU, Jaringan Lokal & Bandwidth Seluruh Sesi */}
              <section className="matrix-panel rounded-xl p-5 sm:p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-lg font-bold text-[#00ff66]">
                      <Activity className="h-5 w-5 shrink-0" />
                      <span>{t.sysMonTitle}</span>
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-[#a7f3d0]/80">{t.sysMonSubtitle}</p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[#00ff66]/40 bg-[#0d2814] px-2.5 py-1 text-[11px] font-semibold text-[#00ff66]">
                    <span className="h-2 w-2 rounded-full bg-[#00ff66] animate-pulse" />
                    {t.sysMonLive}
                    {systemMetrics?.platform ? ` · ${systemMetrics.platform}` : ''}
                  </span>
                </div>

                {(() => {
                  const hist = systemMetrics?.history || [];
                  const cpuHist = hist.map((h) => h.cpuPct);
                  const ramHist = hist.map((h) => h.ramPct);
                  const gpuHist = hist.map((h) => (typeof h.gpuPct === 'number' ? h.gpuPct : 0));
                  const netRxHist = hist.map((h) => h.localRxBps);
                  const netTxHist = hist.map((h) => h.localTxBps);
                  const waRxHist = hist.map((h) => h.waRxBps);
                  const waTxHist = hist.map((h) => h.waTxBps);
                  const memUsedGb = systemMetrics ? (systemMetrics.memory.usedBytes / 1024 ** 3).toFixed(2) : '--';
                  const memTotalGb = systemMetrics ? (systemMetrics.memory.totalBytes / 1024 ** 3).toFixed(2) : '--';
                  const gpuSupported = Boolean(systemMetrics?.gpu?.supportedLiveUsage);
                  const gpuPctVal = systemMetrics?.gpu?.utilizationPct;
                  const maxSessionTotalBytes = Math.max(
                    1,
                    ...(systemMetrics?.bandwidth?.sessions || []).map((x) => x.rxBytes + x.txBytes),
                  );

                  return (
                    <>
                      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {/* CPU */}
                        <div className="rounded-xl border border-[#184a27] bg-[#040c06] p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-xs font-bold text-[#ecfdf5]">
                              <Cpu className="h-4 w-4 text-[#00ff66]" />
                              {t.sysMonCpu}
                            </span>
                            <span className="font-mono text-base font-extrabold text-[#00ff66] tabular-nums">
                              {systemMetrics ? `${systemMetrics.cpu.usagePct.toFixed(1)}%` : '--'}
                            </span>
                          </div>
                          <MetricSparklineChart primaryValues={cpuHist} primaryColor="#00ff66" maxFixed={100} />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#86efac]/75">
                            <span className="truncate">{systemMetrics?.cpu?.model || 'CPU'}</span>
                            <span className="shrink-0 font-mono tabular-nums">
                              {systemMetrics?.cpu?.cores || '--'} cores · load {systemMetrics?.cpu?.loadAvg1m ?? '--'}
                            </span>
                          </div>
                        </div>

                        {/* Memory (RAM) */}
                        <div className="rounded-xl border border-[#184a27] bg-[#040c06] p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-xs font-bold text-[#ecfdf5]">
                              <HardDrive className="h-4 w-4 text-cyan-400" />
                              {t.sysMonMemory}
                            </span>
                            <span className="font-mono text-base font-extrabold text-cyan-300 tabular-nums">
                              {systemMetrics ? `${systemMetrics.memory.usagePct.toFixed(1)}%` : '--'}
                            </span>
                          </div>
                          <MetricSparklineChart primaryValues={ramHist} primaryColor="#22d3ee" maxFixed={100} />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#86efac]/75 tabular-nums">
                            <span>
                              {memUsedGb} GB / {memTotalGb} GB
                            </span>
                            <span className="font-mono">
                              Node RSS: {systemMetrics ? formatBytesShort(systemMetrics.memory.processRssBytes) : '--'}
                            </span>
                          </div>
                        </div>

                        {/* VGA / GPU */}
                        <div className="rounded-xl border border-[#184a27] bg-[#040c06] p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-xs font-bold text-[#ecfdf5]">
                              <Monitor className="h-4 w-4 text-purple-400" />
                              {t.sysMonGpu}
                            </span>
                            <span className="font-mono text-base font-extrabold text-purple-300 tabular-nums">
                              {gpuSupported && typeof gpuPctVal === 'number' ? `${gpuPctVal}%` : 'N/A'}
                            </span>
                          </div>
                          {gpuSupported ? (
                            <MetricSparklineChart primaryValues={gpuHist} primaryColor="#c084fc" maxFixed={100} />
                          ) : (
                            <div className="flex h-[72px] items-center justify-center rounded-lg border border-dashed border-[#1e5c31] bg-[#020804] px-3 text-center text-[11px] text-[#86efac]/70">
                              {t.sysMonGpuUnsupported}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#86efac]/75">
                            <span className="truncate">{systemMetrics?.gpu?.name || '--'}</span>
                            <span className="shrink-0 font-mono tabular-nums">
                              {systemMetrics?.gpu?.vramTotalMb
                                ? `VRAM ${systemMetrics.gpu.vramUsedMb !== null ? `${systemMetrics.gpu.vramUsedMb}/` : ''}${systemMetrics.gpu.vramTotalMb} MB`
                                : 'VRAM N/A'}
                            </span>
                          </div>
                        </div>

                        {/* Jaringan Lokal */}
                        <div className="rounded-xl border border-[#184a27] bg-[#040c06] p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-xs font-bold text-[#ecfdf5]">
                              <Network className="h-4 w-4 text-amber-400" />
                              {t.sysMonLocalNet}
                            </span>
                            <span className="font-mono text-xs font-bold text-amber-300 tabular-nums">
                              ↓ {formatRateShort(systemMetrics?.localNetwork?.rxBps || 0)} · ↑{' '}
                              {formatRateShort(systemMetrics?.localNetwork?.txBps || 0)}
                            </span>
                          </div>
                          <MetricSparklineChart
                            primaryValues={netRxHist}
                            primaryColor="#34d399"
                            secondaryValues={netTxHist}
                            secondaryColor="#fbbf24"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[#86efac]/75">
                            <span className="truncate">
                              {systemMetrics?.localNetwork?.interfaces?.length
                                ? systemMetrics.localNetwork.interfaces
                                    .slice(0, 2)
                                    .map((i) => `${i.name}: ${i.address}`)
                                    .join(' · ')
                                : 'LAN / Interface'}
                            </span>
                            <span className="shrink-0 font-mono tabular-nums">
                              Total ↓ {formatBytesShort(systemMetrics?.localNetwork?.totalRxBytes || 0)} · ↑{' '}
                              {formatBytesShort(systemMetrics?.localNetwork?.totalTxBytes || 0)}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Monitoring Bandwidth Internet Seluruh Sesi */}
                      <div className="rounded-xl border border-[#184a27] bg-[#040c06] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 className="flex items-center gap-2 text-sm font-bold text-[#ecfdf5]">
                              <ArrowUpDown className="h-4 w-4 text-[#00ff66]" />
                              {t.sysMonSessionBw}
                            </h3>
                            <p className="text-[11px] text-[#86efac]/75">
                              {t.sysMonDownloadRate}:{' '}
                              <span className="font-mono font-semibold text-emerald-300">
                                {formatRateShort(systemMetrics?.bandwidth?.totalRxBps || 0)}
                              </span>{' '}
                              · {t.sysMonUploadRate}:{' '}
                              <span className="font-mono font-semibold text-amber-300">
                                {formatRateShort(systemMetrics?.bandwidth?.totalTxBps || 0)}
                              </span>
                            </p>
                          </div>
                          <div className="text-right font-mono text-xs text-[#00ff66] tabular-nums">
                            {t.sysMonTotalTraffic}: ↓ {formatBytesShort(systemMetrics?.bandwidth?.totalRxBytes || 0)} · ↑{' '}
                            {formatBytesShort(systemMetrics?.bandwidth?.totalTxBytes || 0)}
                          </div>
                        </div>

                        <MetricSparklineChart
                          primaryValues={waRxHist}
                          primaryColor="#00ff66"
                          secondaryValues={waTxHist}
                          secondaryColor="#f59e0b"
                        />

                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {(systemMetrics?.bandwidth?.sessions || []).map((sb) => {
                            const totalS = sb.rxBytes + sb.txBytes;
                            const barPct = Math.min(100, Math.round((totalS / maxSessionTotalBytes) * 100));
                            return (
                              <div
                                key={sb.sessionId}
                                className="rounded-lg border border-[#143d20] bg-[#061409] p-2.5 space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="flex min-w-0 items-center gap-1.5 font-semibold text-[#ecfdf5]">
                                    <span>{countryCodeToFlag(sb.countryCode)}</span>
                                    <span className="truncate">{sb.label}</span>
                                  </span>
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase ${
                                      sb.viaProxy
                                        ? 'bg-cyan-500/20 text-cyan-300'
                                        : 'bg-zinc-800 text-zinc-400'
                                    }`}
                                  >
                                    {sb.viaProxy ? sb.proxyProtocol : 'Direct'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2 font-mono text-[10.5px] text-[#86efac]/85 tabular-nums">
                                  <span>
                                    ↓ {formatBytesShort(sb.rxBytes)} · ↑ {formatBytesShort(sb.txBytes)}
                                  </span>
                                  <span className="text-[#00ff66]">
                                    {formatRateShort(sb.rxBps + sb.txBps)}
                                  </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/50">
                                  <div
                                    className="h-full rounded-full bg-[#00ff66] transition-all duration-300"
                                    style={{ width: `${totalS > 0 ? Math.max(4, barPct) : 0}%` }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </section>

              <section className="matrix-panel rounded-xl p-6">
                <h2 className="text-lg font-bold text-[#00ff66]">{t.fixesRunTitle}</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#a7f3d0]/85">
                  {t.fixesRunIntro}
                </p>
                <div className="mt-4 rounded-lg border border-[#1a522b] bg-[#040c06] p-4 text-xs leading-relaxed text-[#00ff66] space-y-1">
                  <div>$ npm run setup</div>
                  <div>$ npm start</div>
                  <div className="pt-2 text-[11px] text-[#a7f3d0]/85">
                    Script Klik 2× Force Install: <span className="text-[#00ff66]">install-windows.bat</span> ·{' '}
                    <span className="text-[#00ff66]">install-windows.ps1</span> ·{' '}
                    <span className="text-[#00ff66]">install-linux.sh</span> ·{' '}
                    <span className="text-[#00ff66]">install-mac.command</span>
                  </div>
                  <div className="text-[11px] text-[#a7f3d0]/85">
                    Script Klik 2× Start (npm start): <span className="text-[#00ff66]">start-windows.bat</span> ·{' '}
                    <span className="text-[#00ff66]">start-windows.ps1</span> ·{' '}
                    <span className="text-[#00ff66]">start-linux.sh</span> ·{' '}
                    <span className="text-[#00ff66]">start-mac.command</span>
                  </div>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#6ee7a0]/85">
                  {t.fixesStandaloneIntro}
                </p>

                {/* Update Paket & Instalasi Modul Server */}
                <div className="mt-5 rounded-xl border border-[#1a522b] bg-[#040c06] p-4 space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-[#ecfdf5]">
                        <PackageCheck className="h-4 w-4 shrink-0 text-[#00ff66]" />
                        <span>{t.npmUpdateTitle}</span>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                            engineAvailable === false || npmUpdateState.missingPackages.length > 0
                              ? 'border-amber-500/50 bg-amber-950/60 text-amber-200'
                              : 'border-[#00ff66]/40 bg-[#0d2814] text-[#00ff66]'
                          }`}
                        >
                          {engineAvailable === false || npmUpdateState.missingPackages.length > 0
                            ? `${t.pkgStatusMissing}${
                                npmUpdateState.missingPackages.length > 0
                                  ? ` (${npmUpdateState.missingPackages.join(', ')})`
                                  : ''
                              }`
                            : t.pkgStatusInstalled}
                        </span>
                      </h3>
                      <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#6ee7a0]/80">
                        {t.npmUpdateSubtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleRunServerTask('setup')}
                      disabled={npmUpdateState.running}
                      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-extrabold transition disabled:cursor-wait disabled:opacity-80 ${
                        engineAvailable === false
                          ? 'bg-[#00ff66] text-[#031207] hover:bg-[#34ff85]'
                          : 'border border-[#1e5c31] bg-[#081a0c] text-[#00ff66] hover:border-[#00ff66]'
                      }`}
                    >
                      {npmUpdateState.running && npmUpdateState.task === 'setup' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{t.setupStartingBtn}</span>
                        </>
                      ) : (
                        <>
                          <Power className="h-4 w-4" />
                          <span>{t.setupStartBtn}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRunServerTask('install_legacy')}
                      disabled={npmUpdateState.running}
                      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-bold transition disabled:cursor-wait disabled:opacity-80 ${
                        engineAvailable === false || npmUpdateState.missingPackages.length > 0
                          ? 'border border-amber-500/60 bg-amber-950/60 text-amber-200 hover:border-amber-400'
                          : 'border border-[#1e5c31] bg-[#081a0c] text-[#a7f3d0] hover:border-[#00ff66]'
                      }`}
                    >
                      {npmUpdateState.running && npmUpdateState.task === 'install_legacy' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{t.installLegacyRunningBtn}</span>
                        </>
                      ) : (
                        <>
                          <PackageCheck className="h-4 w-4" />
                          <span>{t.installLegacyBtn}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRunServerTask('build')}
                      disabled={npmUpdateState.running}
                      className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/55 bg-cyan-950/50 px-4 py-2.5 text-xs font-bold text-cyan-200 transition hover:border-cyan-300 hover:bg-cyan-900/50 disabled:cursor-wait disabled:opacity-80"
                    >
                      {npmUpdateState.running && npmUpdateState.task === 'build' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{t.npmBuildingBtn}</span>
                        </>
                      ) : (
                        <>
                          <Layers className="h-4 w-4" />
                          <span>{t.npmBuildBtn}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRunServerTask('git_update')}
                      disabled={npmUpdateState.running}
                      className="inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-400/60 bg-indigo-950/60 px-4 py-2.5 text-xs font-bold text-indigo-200 transition hover:border-indigo-300 hover:bg-indigo-900/60 disabled:cursor-wait disabled:opacity-80"
                    >
                      {npmUpdateState.running && npmUpdateState.task === 'git_update' ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{t.gitUpdatingBtn}</span>
                        </>
                      ) : (
                        <>
                          <Download className="h-4 w-4" />
                          <span>{t.gitUpdateBtn}</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleRunNpmUpdate}
                      disabled={npmUpdateState.running}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[#00ff66] px-4 py-2.5 text-xs font-extrabold text-[#031207] transition hover:bg-[#34ff85] disabled:cursor-wait disabled:opacity-85"
                    >
                      {npmUpdateState.running && (npmUpdateState.task === 'update' || !npmUpdateState.task) ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>{t.npmUpdatingBtn}</span>
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-4 w-4" />
                          <span>{t.npmUpdateBtn}</span>
                        </>
                      )}
                    </button>
                  </div>

                  {(npmUpdateState.status !== 'idle' || npmUpdateState.output) && (
                    <div className="space-y-2">
                      {npmUpdateState.message && (
                        <div
                          className={`rounded-lg border px-3 py-2 text-[11.5px] font-medium ${
                            npmUpdateState.status === 'done'
                              ? 'border-[#00ff66]/45 bg-[#0d2814] text-[#00ff66]'
                              : npmUpdateState.status === 'error'
                                ? 'border-red-500/45 bg-red-950/50 text-red-300'
                                : 'border-amber-500/45 bg-amber-950/40 text-amber-200'
                          }`}
                        >
                          {npmUpdateState.message}
                        </div>
                      )}
                      {npmUpdateState.output && (
                        <pre className="max-h-52 overflow-auto rounded-lg border border-[#143d20] bg-[#020603] p-3 text-[11px] leading-relaxed text-[#a7f3d0] whitespace-pre-wrap break-words">
                          {npmUpdateState.output}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </section>

              <section className="matrix-panel rounded-xl p-6 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-[#00ff66]">{t.fixesFilesTitle}</h2>
                    <p className="mt-0.5 text-xs text-[#6ee7a0]/75">{t.fixesFilesSubtitle}</p>
                  </div>
                  <div className="flex flex-wrap gap-1 rounded-lg border border-[#184a27] bg-[#040c06] p-1">
                    {(['server.js', 'index.html', 'package.json'] as StandaloneName[]).map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setSelectedFileCode(name)}
                        className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                          selectedFileCode === name
                            ? 'bg-[#00ff66] font-bold text-[#031207]'
                            : 'text-[#86efac] hover:bg-[#0d2814]'
                        }`}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#184a27] pb-3">
                  <div className="flex items-center gap-2 text-xs text-[#86efac]">
                    <FileCode2 className="h-4 w-4 text-[#00ff66]" />
                    <span className="font-semibold text-[#ecfdf5]">{selectedFileCode}</span>
                    <span aria-hidden="true" className="text-[#215c34]">·</span>
                    <span className="tabular-nums">
                      {((fixedFiles.find((f) => f.name === selectedFileCode)?.size ?? codeContent.length) / 1024).toFixed(1)} KB
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyText('code-view', codeContent)}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-medium text-[#86efac] hover:border-[#00ff66]"
                    >
                      {copiedKey === 'code-view' ? <Check className="h-3.5 w-3.5 text-[#00ff66]" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey === 'code-view' ? t.copied : t.fixesCopyCode}
                    </button>
                    <a
                      href={`/api/fixed-files/${encodeURIComponent(selectedFileCode)}?download=1`}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00ff66] px-3 py-1.5 text-xs font-bold text-[#031207] hover:bg-[#34ff85]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {t.fixesDownload} {selectedFileCode}
                    </a>
                  </div>
                </div>

                <div className="max-h-[420px] overflow-auto rounded-lg border border-[#184a27] bg-[#020603] p-4">
                  <pre className="text-xs leading-relaxed text-[#86efac]">
                    {loadingCode ? t.fixesLoadingCode : codeContent}
                  </pre>
                </div>
              </section>

              <section className="matrix-panel rounded-xl p-6 space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h2 className="text-base font-bold text-[#00ff66]">{t.fixesListTitle(visibleFixes.length)}</h2>
                    <p className="mt-0.5 text-xs text-[#6ee7a0]/75">{t.fixesListSubtitle}</p>
                  </div>
                  <div className="flex flex-wrap gap-1 rounded-lg border border-[#184a27] bg-[#040c06] p-1">
                    {(['semua', 'server.js', 'index.html', 'package.json'] as FileFilter[]).map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setFixFilter(item)}
                        className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                          fixFilter === item
                            ? 'bg-[#00ff66] font-bold text-[#031207]'
                            : 'text-[#86efac] hover:bg-[#0d2814]'
                        }`}
                      >
                        {item === 'semua' ? t.fixesAll : item}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="divide-y divide-[#143d20] border-t border-[#143d20]">
                  {visibleFixes.map((bug) => (
                    <article key={bug.id} className="py-4">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#6ee7a0]/80">
                        <span className="font-semibold text-[#86efac]">{bug.file}</span>
                        <span aria-hidden="true" className="text-[#215c34]">·</span>
                        <span className={severityStyle(bug.severity)}>{bug.severity}</span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-[#ecfdf5]">{bug.title}</h3>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#a7f3d0]/80">
                        <span className="font-semibold text-[#d1fae5]">{t.fixesProblem}</span> {bug.problem}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-[#a7f3d0]/90">
                        <span className="font-semibold text-[#00ff66]">{t.fixesFix}</span> {bug.fix}
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            </div>
          )}
        </main>
      </div>

      {/* Modal Konfirmasi */}
      {confirmState.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
        >
          <div className="matrix-panel w-full max-w-md rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h3 id="confirm-modal-title" className="text-sm font-bold text-[#00ff66]">
                {confirmState.title}
              </h3>
              <button
                type="button"
                onClick={() => setConfirmState((prev) => ({ ...prev, open: false }))}
                className="rounded p-1 text-[#86efac] hover:bg-[#0d2814]"
                aria-label={t.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[#a7f3d0]">{confirmState.description}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmState((prev) => ({ ...prev, open: false }))}
                className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-4 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmState.onConfirm;
                  setConfirmState((prev) => ({ ...prev, open: false }));
                  fn();
                }}
                className={`whitespace-nowrap rounded-lg px-4 py-2 text-xs font-bold ${
                  confirmState.destructive
                    ? 'bg-red-600 text-white hover:bg-red-500'
                    : 'bg-[#00ff66] text-[#031207] hover:bg-[#34ff85]'
                }`}
              >
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal URL Server */}
      {serverModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="server-modal-title"
        >
          <div className="matrix-panel w-full max-w-md rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="server-modal-title" className="text-sm font-bold text-[#00ff66]">
                  {t.serverModalTitle}
                </h2>
                <p className="mt-1 text-xs text-[#6ee7a0]/80">
                  {t.serverModalDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setServerModalOpen(false)}
                className="rounded p-1 text-[#86efac] hover:bg-[#0d2814]"
                aria-label={t.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label htmlFor="backend-url-input" className="mb-1.5 block text-xs text-[#86efac]">
                {t.serverInputLabel}
              </label>
              <input
                id="backend-url-input"
                type="text"
                value={serverDraft}
                onChange={(e) => setServerDraft(e.target.value)}
                placeholder="http://localhost:3000"
                className="matrix-input w-full rounded-lg px-3.5 py-2 text-xs"
              />
              {serverError && <p className="mt-1.5 text-xs text-red-400">{serverError}</p>}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const localUrl = 'http://localhost:3000';
                    setServerDraft(localUrl);
                    setBackendUrl(localUrl);
                    window.localStorage.setItem('wa_tool_backend_url', localUrl);
                    setServerError('');
                    setServerModalOpen(false);
                  }}
                  className="whitespace-nowrap text-xs font-semibold text-[#00ff66] hover:underline"
                >
                  {t.useLocalhost}
                </button>
                <button
                  type="button"
                  onClick={handleResetServerUrl}
                  className="whitespace-nowrap text-xs text-[#6ee7a0] hover:text-[#00ff66] hover:underline"
                >
                  {t.useDefault}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setServerModalOpen(false)}
                  className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-4 py-2 text-xs text-[#86efac]"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={handleSaveServerUrl}
                  className="whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85]"
                >
                  {t.saveConnect}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Panduan Install Desktop / Perangkat */}
      {installGuideOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-modal-title"
        >
          <div className="matrix-panel w-full max-w-md rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <h3 id="install-modal-title" className="text-sm font-bold text-[#00ff66]">
                {isIOSDevice ? t.installIosTitle : t.installDesktopTitle}
              </h3>
              <button
                type="button"
                onClick={() => setInstallGuideOpen(false)}
                className="rounded p-1 text-[#86efac] hover:bg-[#0d2814]"
                aria-label={t.close}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {isIOSDevice ? (
              <ol className="list-decimal space-y-2 pl-5 text-xs leading-relaxed text-[#a7f3d0]">
                <li>{t.installIosStep1}</li>
                <li>{t.installIosStep2}</li>
              </ol>
            ) : (
              <div className="space-y-3 text-xs leading-relaxed text-[#a7f3d0]">
                <p>{t.installDesktopIntro}</p>
                <ol className="list-decimal space-y-2 pl-5">
                  <li>{t.installDesktopStep1}</li>
                  <li>{t.installDesktopStep2}</li>
                  <li>{t.installDesktopStep3}</li>
                </ol>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {!isIOSDevice && (
                <button
                  type="button"
                  onClick={() => copyText('install-url', window.location.origin)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3.5 py-2 text-xs text-[#86efac] hover:border-[#00ff66]"
                >
                  {copiedKey === 'install-url' ? (
                    <Check className="h-3.5 w-3.5 text-[#00ff66]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey === 'install-url' ? t.urlCopied : t.copyAppUrl}
                </button>
              )}
              <button
                type="button"
                onClick={() => setInstallGuideOpen(false)}
                className="ml-auto whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85]"
              >
                {t.gotIt}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Pratinjau Foto Mengambang (Next / Back + Tautan Nomor WA) */}
      {previewGallery && currentPreviewItem && (() => {
        const safeSrc = getSafePreviewUrl(
          currentPreviewItem.url,
          Boolean(currentPreviewItem.allowDataImage),
        );
        const derivedDigits =
          (currentPreviewItem.waLinkDigits || '').replace(/[^0-9]/g, '') ||
          cleanAndFormatNumber(currentPreviewItem.label).replace(/[^0-9]/g, '');
        const validDigits = derivedDigits.length >= 5 ? derivedDigits : '';
        const hasMultiple = previewGallery.items.length > 1;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="photo-modal-title"
            onClick={() => setPreviewGallery(null)}
          >
            <div
              className="matrix-panel relative flex w-full max-w-2xl flex-col overflow-hidden rounded-xl shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-4 border-b border-[#184a27] bg-[#061409] px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 id="photo-modal-title" className="truncate text-sm font-bold text-[#00ff66] tabular-nums">
                      {currentPreviewItem.label}
                    </h3>
                    {hasMultiple && (
                      <span className="text-xs font-medium text-[#6ee7a0]/80 tabular-nums">
                        {previewGallery.index + 1} / {previewGallery.items.length}
                      </span>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-[#6ee7a0]/75">
                    {currentPreviewItem.subtitle || t.photoPreviewSub}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewGallery(null)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1e5c31] bg-[#0a1d0e] text-[#86efac] transition hover:border-[#00ff66] hover:bg-[#0d2814] hover:text-[#ecfdf5]"
                  aria-label={t.close}
                  title={t.photoCloseTitle}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="relative flex min-h-[260px] items-center justify-center bg-[#040c06] p-4 sm:px-14">
                {hasMultiple && (
                  <button
                    type="button"
                    onClick={() => stepPhotoPreview(-1)}
                    aria-label={t.photoPrev}
                    title={t.photoPrev}
                    className="absolute left-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-[#1e5c31] bg-[#061409]/90 text-[#86efac] shadow-lg transition hover:border-[#00ff66] hover:bg-[#0d2814] hover:text-[#00ff66]"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                )}

                {safeSrc ? (
                  <img
                    src={safeSrc}
                    alt={`${currentPreviewItem.label}`}
                    referrerPolicy="no-referrer"
                    className="max-h-[68vh] max-w-full rounded-lg border border-[#184a27] object-contain"
                  />
                ) : (
                  <p className="text-xs text-red-400">{t.photoLoadError}</p>
                )}

                {hasMultiple && (
                  <button
                    type="button"
                    onClick={() => stepPhotoPreview(1)}
                    aria-label={t.photoNext}
                    title={t.photoNext}
                    className="absolute right-3 top-1/2 z-10 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-[#1e5c31] bg-[#061409]/90 text-[#86efac] shadow-lg transition hover:border-[#00ff66] hover:bg-[#0d2814] hover:text-[#00ff66]"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#184a27] bg-[#061409] px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  {validDigits && (
                    <a
                      href={`https://wa.me/${validDigits}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00ff66] hover:underline tabular-nums"
                    >
                      WhatsApp: +{validDigits}
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  {validDigits && isSocketConnected && isWhatsAppReady && (
                    <button
                      type="button"
                      onClick={() => {
                        setPreviewGallery(null);
                        handleOpenChatByPhone(validDigits);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#1e5c31] bg-[#081a0c] px-2.5 py-1 text-xs font-medium text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      {t.openChat}
                    </button>
                  )}
                  {safeSrc && /^https?:\/\//i.test(safeSrc) && (
                    <a
                      href={safeSrc}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs text-[#6ee7a0] hover:text-[#00ff66] hover:underline"
                    >
                      {t.originalImage}
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {hasMultiple && (
                    <>
                      <button
                        type="button"
                        onClick={() => stepPhotoPreview(-1)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        {t.back}
                      </button>
                      <button
                        type="button"
                        onClick={() => stepPhotoPreview(1)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]"
                      >
                        {t.next}
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setPreviewGallery(null)}
                    className="whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3.5 py-1.5 text-xs font-semibold text-[#86efac] hover:border-[#00ff66] hover:text-[#ecfdf5]"
                  >
                    {t.close}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Dialog Info Pesan (Centang Biru & Abu-Abu — Waktu Tersampaikan & Dibaca) */}
      {messageInfoModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="msgInfoTitle"
          onClick={() => setMessageInfoModal(null)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-xl border border-[#2f3d45] bg-[#111b21] text-[#e9edef] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#222e35] bg-[#202c33] px-4 py-3">
              <h3 id="msgInfoTitle" className="text-sm font-semibold text-[#e9edef]">
                {t.inboxMsgInfoTitle}
              </h3>
              <button
                type="button"
                onClick={() => setMessageInfoModal(null)}
                aria-label={t.close}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="max-h-[75vh] space-y-4 overflow-y-auto p-4">
              {/* Preview pesan */}
              <div className="rounded-lg bg-[#005c4b] px-3 py-2 text-[13px] text-[#e9edef]">
                <p className="line-clamp-3 whitespace-pre-wrap break-words">
                  {messageInfoModal.message.body || `[${messageInfoModal.message.type}]`}
                </p>
                <div className="mt-1 flex items-center justify-end gap-1.5 text-[11px] text-[#ffffff99] tabular-nums">
                  <span>{formatReceiptDateTime(messageInfoModal.message.timestamp, lang)}</span>
                  {renderAckIcon(messageInfoModal.ackMeta?.ack ?? messageInfoModal.message.ack ?? 1, false, messageInfoModal.ackMeta)}
                </div>
              </div>

              {messageInfoModal.loading && (
                <div className="flex items-center gap-2 rounded-lg bg-[#202c33] px-3 py-2 text-xs text-[#aebac1]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#00a884]" />
                  <span>{t.inboxLoadingMsgInfo}</span>
                </div>
              )}

              {messageInfoModal.error && (
                <div className="rounded-lg border border-red-500/40 bg-red-950/50 px-3 py-2 text-xs text-red-200">
                  {messageInfoModal.error}
                </div>
              )}

              {/* Ringkasan status 3 tahap */}
              <div className="space-y-2 rounded-xl border border-[#222e35] bg-[#182229] p-3">
                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-xs">
                    <CheckCheck className="h-4 w-4 text-[#53bdeb]" />
                    <span className="font-medium text-[#e9edef]">{t.inboxReadAtLabel}</span>
                  </div>
                  <span className="text-xs text-[#aebac1] tabular-nums">
                    {messageInfoModal.ackMeta?.readAt
                      ? formatReceiptDateTime(messageInfoModal.ackMeta.readAt, lang)
                      : t.inboxWaitingReceipt}
                  </span>
                </div>

                <div className="border-t border-[#222e35]" />

                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-xs">
                    <CheckCheck className="h-4 w-4 text-[#9ca9b0]" />
                    <span className="font-medium text-[#e9edef]">{t.inboxDeliveredAtLabel}</span>
                  </div>
                  <span className="text-xs text-[#aebac1] tabular-nums">
                    {messageInfoModal.ackMeta?.deliveredAt
                      ? formatReceiptDateTime(messageInfoModal.ackMeta.deliveredAt, lang)
                      : t.inboxWaitingReceipt}
                  </span>
                </div>

                <div className="border-t border-[#222e35]" />

                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-xs">
                    <Check className="h-4 w-4 text-[#8696a0]" />
                    <span className="font-medium text-[#e9edef]">{t.inboxSentAtLabel}</span>
                  </div>
                  <span className="text-xs text-[#aebac1] tabular-nums">
                    {formatReceiptDateTime(
                      messageInfoModal.ackMeta?.sentAt ?? messageInfoModal.message.timestamp,
                      lang,
                    ) || '-'}
                  </span>
                </div>
              </div>

              {/* Detail per penerima (khusus grup bila tersedia) */}
              {(messageInfoModal.read.length > 0 || messageInfoModal.played.length > 0) && (
                <div className="space-y-1.5 rounded-xl border border-[#222e35] bg-[#182229] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#53bdeb]">
                    {t.inboxReadByRecipients}
                  </p>
                  <div className="divide-y divide-[#222e35]">
                    {[...messageInfoModal.read, ...messageInfoModal.played].slice(0, 15).map((r, i) => (
                      <div key={`${r.id}-${i}`} className="flex items-center justify-between py-1.5 text-xs">
                        <span className="truncate text-[#e9edef] tabular-nums">
                          +{r.id.split('@')[0] || r.id}
                        </span>
                        <span className="shrink-0 text-[#8696a0] tabular-nums">
                          {formatReceiptDateTime(r.t, lang) || '-'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {messageInfoModal.readRemaining > 0 && (
                    <p className="pt-1 text-[11px] text-[#8696a0]">
                      {t.inboxRemainingCount(messageInfoModal.readRemaining)}
                    </p>
                  )}
                </div>
              )}

              {messageInfoModal.delivery.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-[#222e35] bg-[#182229] p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#9ca9b0]">
                    {t.inboxDeliveredToRecipients}
                  </p>
                  <div className="divide-y divide-[#222e35]">
                    {messageInfoModal.delivery.slice(0, 15).map((r, i) => (
                      <div key={`${r.id}-${i}`} className="flex items-center justify-between py-1.5 text-xs">
                        <span className="truncate text-[#e9edef] tabular-nums">
                          +{r.id.split('@')[0] || r.id}
                        </span>
                        <span className="shrink-0 text-[#8696a0] tabular-nums">
                          {formatReceiptDateTime(r.t, lang) || '-'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {messageInfoModal.deliveryRemaining > 0 && (
                    <p className="pt-1 text-[11px] text-[#8696a0]">
                      {t.inboxRemainingCount(messageInfoModal.deliveryRemaining)}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Panel Drawer / Modal Log Notifikasi & Error */}
      {notifPanelOpen && (
        <div
          className="fixed inset-0 z-[9990] flex items-start justify-end bg-black/55 p-3 pt-16 backdrop-blur-[2px] sm:p-5 sm:pt-20"
          onClick={() => setNotifPanelOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={t.notifLogTitle}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#1e5c31] bg-[#061409] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#184a27] px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 shrink-0 text-[#00ff66]" />
                  <h2 className="truncate text-sm font-bold text-[#ecfdf5]">{t.notifLogTitle}</h2>
                </div>
                <p className="mt-0.5 text-[11px] text-[#6ee7a0]/75">{t.notifLogSubtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setNotifPanelOpen(false)}
                aria-label={t.close}
                className="rounded-lg p-1.5 text-[#6ee7a0]/80 hover:bg-[#0d2814] hover:text-[#ecfdf5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#143d20] px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { key: 'all', label: `${t.notifLogTabAll} (${notifLog.length})` },
                  { key: 'error', label: `${t.notifLogTabError} (${errorNotifCount})` },
                  { key: 'warning', label: `${t.notifLogTabWarning} (${warningNotifCount})` },
                  { key: 'info', label: `${t.notifLogTabInfo} (${infoNotifCount})` },
                ] as const).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setNotifFilter(tab.key)}
                    className={`rounded-md px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                      notifFilter === tab.key
                        ? 'bg-[#00ff66] text-[#031207]'
                        : 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {notifLog.length > 0 && (
                <button
                  type="button"
                  onClick={() => setNotifLog([])}
                  className="inline-flex items-center gap-1 rounded-md border border-red-500/40 bg-red-950/40 px-2 py-1 text-[10.5px] font-semibold text-red-300 hover:bg-red-900/50"
                >
                  <Trash2 className="h-3 w-3" />
                  {t.notifLogClearAll}
                </button>
              )}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {filteredNotifLog.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-[#6ee7a0]/65">
                  <Bell className="h-7 w-7 opacity-40" />
                  <span>{t.notifLogEmpty}</span>
                </div>
              ) : (
                filteredNotifLog.map((entry) => {
                  const badgeStyle =
                    entry.type === 'success'
                      ? 'bg-emerald-500 text-white'
                      : entry.type === 'warning'
                        ? 'bg-amber-500 text-white'
                        : entry.type === 'error'
                          ? 'bg-red-500 text-white'
                          : 'bg-sky-500 text-white';
                  const timeStr = new Date(entry.timestamp).toLocaleTimeString(
                    lang === 'en' ? 'en-US' : 'id-ID',
                    { hour: '2-digit', minute: '2-digit', second: '2-digit' },
                  );
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-[#184a27] bg-[#040c06] p-3 transition-colors hover:border-[#00ff66]/45"
                    >
                      <div className="flex items-start gap-2.5">
                        <div className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${badgeStyle}`}>
                          {entry.type === 'success' ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : entry.type === 'warning' ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : entry.type === 'error' ? (
                            <AlertCircle className="h-3.5 w-3.5" />
                          ) : (
                            <Info className="h-3.5 w-3.5" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[11.5px] font-bold text-[#ecfdf5]">
                              {entry.title}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-[#6ee7a0]/70 tabular-nums">
                              {timeStr}
                            </span>
                          </div>
                          <p className="mt-1 select-text break-words text-[11px] leading-relaxed text-[#bbf7d0]/90">
                            {entry.message}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Facebook-style Toast Notifications (5 detik otomatis hilang) */}
      {toasts.length > 0 && (
        <div
          className="pointer-events-none fixed bottom-4 left-3 right-3 z-[9999] flex flex-col gap-2.5 sm:bottom-5 sm:left-5 sm:right-auto sm:w-full sm:max-w-[360px]"
          aria-live="polite"
          aria-atomic="false"
        >
          {toasts.map((toast) => {
            const badgeStyle =
              toast.type === 'success'
                ? 'bg-emerald-500 text-white'
                : toast.type === 'warning'
                  ? 'bg-amber-500 text-white'
                  : toast.type === 'error'
                    ? 'bg-red-500 text-white'
                    : 'bg-sky-500 text-white';
            const barStyle =
              toast.type === 'success'
                ? 'bg-emerald-400'
                : toast.type === 'warning'
                  ? 'bg-amber-400'
                  : toast.type === 'error'
                    ? 'bg-red-400'
                    : 'bg-sky-400';
            return (
              <div
                key={toast.id}
                role="status"
                onClick={openNotifPanel}
                title={t.notifLogTitle}
                className="wantap-toast pointer-events-auto relative cursor-pointer overflow-hidden rounded-xl border border-[#1e5c31] bg-[#07150b]/95 p-3 shadow-[0_14px_34px_rgba(0,0,0,0.52)] backdrop-blur-md transition hover:border-[#00ff66]/60"
              >
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full shadow-sm ${badgeStyle}`}>
                    {toast.type === 'success' ? (
                      <Check className="h-4 w-4" />
                    ) : toast.type === 'warning' ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : toast.type === 'error' ? (
                      <AlertCircle className="h-4 w-4" />
                    ) : (
                      <Info className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 pr-1">
                    <p className="wantap-toast-title text-[12.5px] font-bold leading-tight text-[#ecfdf5]">
                      {toast.title}
                    </p>
                    <p className="wantap-toast-msg mt-0.5 break-words text-[11.5px] leading-snug text-[#bbf7d0]/90">
                      {toast.message}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      dismissToast(toast.id);
                    }}
                    aria-label="Tutup notifikasi"
                    className="wantap-toast-close -mr-1 -mt-0.5 shrink-0 rounded-full p-1 text-[#6ee7a0]/70 transition hover:bg-[#0d2814] hover:text-[#ecfdf5]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-white/10">
                  <div className={`wantap-toast-progress h-full ${barStyle}`} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Pengaturan Warna UI (Spektrum Lengkap) */}
      {uiPanelOpen && (
        <div
          className="fixed inset-0 z-[9992] flex items-start justify-end bg-black/55 p-3 pt-16 backdrop-blur-[2px] sm:p-5 sm:pt-20"
          role="dialog"
          aria-modal="true"
          aria-label={t.uiPanelTitle}
          onClick={(e) => {
            if (e.target === e.currentTarget) setUiPanelOpen(false);
          }}
        >
          <div className="ui-custom-box-surface flex max-h-[84vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#1e5c31] bg-[#061409] shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#184a27] px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Palette className="h-4 w-4 text-[#00ff66]" />
                  <h2 className="truncate text-sm font-bold text-[#ecfdf5]">{t.uiPanelTitle}</h2>
                </div>
                <p className="mt-0.5 text-[11px] text-[#6ee7a0]/75">{t.uiPanelSubtitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setUiPanelOpen(false)}
                aria-label="Tutup"
                className="rounded-lg p-1.5 text-[#6ee7a0]/80 hover:bg-[#0d2814] hover:text-[#ecfdf5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
              {/* Mode Dasar Gelap / Terang */}
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[#184a27] bg-[#040c06] p-3">
                <span className="font-bold text-[#d1fae5]">{t.uiThemeModeLabel}</span>
                <div className="inline-flex rounded-lg border border-[#1e5c31] bg-[#07150a] p-0.5">
                  <button
                    type="button"
                    onClick={() => setTheme('dark')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                      theme === 'dark' ? 'bg-[#00ff66] text-[#031207]' : 'text-[#86efac] hover:text-[#ecfdf5]'
                    }`}
                  >
                    <Moon className="h-3 w-3" />
                    {t.themeDark}
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme('light')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition ${
                      theme === 'light' ? 'bg-[#00ff66] text-[#031207]' : 'text-[#86efac] hover:text-[#ecfdf5]'
                    }`}
                  >
                    <Sun className="h-3 w-3" />
                    {t.themeLight}
                  </button>
                </div>
              </div>

              {(
                [
                  {
                    key: 'boxColor' as const,
                    label: t.uiColorBox,
                    fallbackHex: theme === 'light' ? '#ffffff' : '#071209',
                  },
                  {
                    key: 'buttonColor' as const,
                    label: t.uiColorButton,
                    fallbackHex: theme === 'light' ? '#059669' : '#00ff66',
                  },
                  {
                    key: 'bgColor' as const,
                    label: t.uiColorBg,
                    fallbackHex: theme === 'light' ? '#f3f7f4' : '#18181b',
                  },
                  {
                    key: 'textColor' as const,
                    label: t.uiColorText,
                    fallbackHex: theme === 'light' ? '#0b2416' : '#d1fae5',
                  },
                ] as const
              ).map((item) => {
                const activeColor = uiCustomColors[item.key];
                const pickerVal = activeColor || item.fallbackHex;
                return (
                  <div
                    key={item.key}
                    className="space-y-2.5 rounded-xl border border-[#184a27] bg-[#040c06] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#ecfdf5]">{item.label}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10.5px] font-mono text-[#6ee7a0]/80 uppercase">
                          {activeColor || t.uiColorDefault}
                        </span>
                        {activeColor && (
                          <button
                            type="button"
                            onClick={() =>
                              setUiCustomColors((prev) => ({ ...prev, [item.key]: '' }))
                            }
                            className="rounded border border-[#1e5c31] px-1.5 py-0.5 text-[10px] text-[#86efac] hover:border-[#00ff66]"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <label className="relative h-9 w-14 shrink-0 overflow-hidden rounded-lg border border-[#1e5c31] shadow-inner cursor-pointer">
                        <input
                          type="color"
                          value={pickerVal}
                          onChange={(e) => {
                            const nextHex = sanitizeHexColor(e.target.value);
                            if (nextHex) {
                              setUiCustomColors((prev) => ({ ...prev, [item.key]: nextHex }));
                            }
                          }}
                          aria-label={item.label}
                          className="ui-color-spectrum-input h-full w-full"
                        />
                      </label>
                      <input
                        type="text"
                        value={uiHexDrafts[item.key] ?? pickerVal}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setUiHexDrafts((prev) => ({ ...prev, [item.key]: raw }));
                          const trimmed = raw.trim();
                          if (HEX_COLOR_RE.test(trimmed)) {
                            setUiCustomColors((prev) => ({ ...prev, [item.key]: trimmed.toLowerCase() }));
                          }
                        }}
                        onBlur={() => {
                          setUiHexDrafts((prev) => {
                            const next = { ...prev };
                            delete next[item.key];
                            return next;
                          });
                        }}
                        maxLength={7}
                        placeholder="#00ff66"
                        className="matrix-input min-w-0 flex-1 rounded-lg px-2.5 py-1.5 font-mono text-xs uppercase"
                      />
                    </div>

                    <div>
                      <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#6ee7a0]/65">
                        {t.uiPresetLabel}
                      </p>
                      <div className="grid grid-cols-8 gap-1.5">
                        {UI_SPECTRUM_PRESETS.map((hex) => {
                          const isSelected = activeColor.toLowerCase() === hex.toLowerCase();
                          return (
                            <button
                              key={`${item.key}-${hex}`}
                              type="button"
                              title={hex.toUpperCase()}
                              aria-label={`${item.label} ${hex}`}
                              onClick={() =>
                                setUiCustomColors((prev) => ({ ...prev, [item.key]: hex }))
                              }
                              className={`h-6 w-full rounded-md border transition-transform hover:scale-110 ${
                                isSelected
                                  ? 'border-white ring-2 ring-[#00ff66] scale-105'
                                  : 'border-white/20'
                              }`}
                              style={{ backgroundColor: hex }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-[#184a27] px-4 py-3">
              <button
                type="button"
                onClick={() =>
                  setUiCustomColors({ boxColor: '', buttonColor: '', bgColor: '', textColor: '' })
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-1.5 text-[11px] font-bold text-red-300 hover:bg-red-900/50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t.uiColorReset}
              </button>
              <button
                type="button"
                onClick={() => setUiPanelOpen(false)}
                className="rounded-lg bg-[#00ff66] px-4 py-1.5 text-[11px] font-extrabold text-[#031207] hover:bg-[#34ff85]"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Story / Status Viewer Modal 100% Ala WhatsApp Web (Instant Thumbnail + Auto-Advance + Balas) */}
      {activeStoryGroupIdx !== null && inboxStories[activeStoryGroupIdx] && (() => {
        const group = inboxStories[activeStoryGroupIdx];
        const item = group.items[activeStoryItemIdx] || group.items[0];
        if (!item) return null;
        const cached = storyMediaCache[item.id];
        const safeThumb = getSafeMediaDataUrl(item.thumbnail);
        const goNext = () => {
          if (activeStoryItemIdx + 1 < group.items.length) {
            setActiveStoryItemIdx(activeStoryItemIdx + 1);
          } else if (activeStoryGroupIdx + 1 < inboxStories.length) {
            setActiveStoryGroupIdx(activeStoryGroupIdx + 1);
            setActiveStoryItemIdx(0);
          } else {
            setActiveStoryGroupIdx(null);
          }
        };
        const goPrev = () => {
          if (activeStoryItemIdx > 0) {
            setActiveStoryItemIdx(activeStoryItemIdx - 1);
          } else if (activeStoryGroupIdx > 0) {
            const prevGroup = inboxStories[activeStoryGroupIdx - 1];
            setActiveStoryGroupIdx(activeStoryGroupIdx - 1);
            setActiveStoryItemIdx(Math.max(0, (prevGroup?.items?.length || 1) - 1));
          }
        };
        const bgHex = /^#[0-9a-fA-F]{6}$/.test(item.backgroundColor) ? item.backgroundColor : '#075e54';
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-3 sm:p-6">
            <div className="relative flex h-full max-h-[820px] w-full max-w-[460px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0b141a] shadow-2xl">
              {/* Segmented Progress Bar */}
              <div className="flex gap-1 px-3 pt-3">
                {group.items.map((st, sIdx) => (
                  <div key={st.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                    <div
                      className={`h-full rounded-full bg-white transition-all duration-300 ${
                        sIdx < activeStoryItemIdx ? 'w-full' : sIdx === activeStoryItemIdx ? 'w-full opacity-95' : 'w-0'
                      }`}
                    />
                  </div>
                ))}
              </div>
              {/* Story Header */}
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#2a3942] text-xs font-semibold text-white">
                    {group.profilePicUrl ? (
                      <img src={group.profilePicUrl} alt={getStoryDisplayName(group)} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                    ) : (
                      (getStoryDisplayName(group) || '?').slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-[13.5px] font-semibold text-white">{getStoryDisplayName(group)}</p>
                    <p className="text-[11px] text-white/65 tabular-nums">
                      {item.timestamp
                        ? new Date(item.timestamp * 1000).toLocaleString('id-ID', {
                            day: '2-digit',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setStoryPaused((p) => !p)}
                    aria-label={storyPaused ? 'Lanjutkan story' : 'Jeda story'}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                  >
                    {storyPaused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveStoryGroupIdx(null)}
                    aria-label="Tutup Story"
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              {/* Story Content */}
              <div
                className="relative flex flex-1 items-center justify-center overflow-hidden p-4"
                style={!item.hasMedia ? { backgroundColor: bgHex } : undefined}
              >
                {item.hasMedia ? (
                  cached?.dataUrl ? (
                    item.type === 'video' || (cached.mimetype && cached.mimetype.startsWith('video/')) ? (
                      <video
                        src={cached.dataUrl}
                        controls
                        autoPlay
                        onEnded={goNext}
                        className="max-h-full max-w-full rounded-lg object-contain"
                      />
                    ) : (
                      <img
                        src={cached.dataUrl}
                        alt={item.caption || 'Story'}
                        className="max-h-full max-w-full rounded-lg object-contain"
                      />
                    )
                  ) : cached?.error ? (
                    <p className="px-6 text-center text-xs text-amber-300">{cached.error}</p>
                  ) : (
                    <div className="relative flex h-full w-full items-center justify-center">
                      {safeThumb && (
                        <img
                          src={safeThumb}
                          alt=""
                          className="max-h-full max-w-full rounded-lg object-contain opacity-75 blur-[3px] scale-105"
                        />
                      )}
                      <div className="absolute flex flex-col items-center gap-2 rounded-xl bg-black/45 px-4 py-3 text-white/90 backdrop-blur-sm">
                        <Loader2 className="h-6 w-6 animate-spin text-[#00a884]" />
                        <span className="text-xs">Memuat HD...</span>
                      </div>
                    </div>
                  )
                ) : (
                  <p className="max-w-full break-words text-center text-xl font-medium leading-relaxed text-white whitespace-pre-wrap">
                    {item.body || item.caption || '(Status teks kosong)'}
                  </p>
                )}

                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Sebelumnya"
                  className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/65"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Berikutnya"
                  className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/65"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </div>
              {item.hasMedia && (item.caption || item.body) && (
                <div className="bg-black/75 px-4 py-2.5 text-center text-[13px] text-white/95">
                  {item.caption || item.body}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-[#111b21]/95 px-4 py-2.5">
                <span className="text-[11px] text-white/60 tabular-nums">
                  {activeStoryItemIdx + 1} / {group.items.length}
                </span>
                {(group.phoneDigits || group.authorId) && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = group.phoneDigits || group.authorId;
                      setActiveStoryGroupIdx(null);
                      if (target) handleOpenChatByPhone(target);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[#00a884] px-3.5 py-1.5 text-xs font-semibold text-[#111b21] hover:bg-[#06cf9c]"
                  >
                    <Reply className="h-3.5 w-3.5" />
                    <span>Balas di Chat</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Indikator Mode Offline */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/60 bg-amber-950/95 px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg">
          <span className="h-2 w-2 rounded-full bg-amber-400" />
          {t.offlineNotice}
        </div>
      )}
    </div>
  );
}
