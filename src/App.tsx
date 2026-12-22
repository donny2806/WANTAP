import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  LogOut,
  MessageSquare,
  Mic,
  MonitorDown,
  Paperclip,
  Pause,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Play,
  QrCode,
  RefreshCw,
  Reply,
  Search,
  Send,
  Server,
  Square,
  Sticker,
  Trash2,
  Upload,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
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

type PageView = 'tools' | 'send' | 'inbox' | 'fixes';
type ScanType = 'mass' | 'instant' | null;
type FileFilter = 'semua' | 'server.js' | 'index.html' | 'package.json';
type StandaloneName = 'server.js' | 'index.html' | 'package.json';
type SendStatus = 'pending' | 'sending' | 'sent' | 'failed';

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
}

interface ScanRow {
  index: number;
  originalNumber: string;
  waLinkDigits: string;
  isRegistered: boolean;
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
  type: 'info' | 'success' | 'error';
  text: string;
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

type AttachmentKind = 'image' | 'video' | 'audio' | 'voice' | 'document';

interface StagedAttachment {
  kind: AttachmentKind;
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
  profilePicUrl: string | null;
  unreadCount: number;
  timestamp: number;
  lastMessagePreview: string;
  lastMessageFromMe: boolean;
  lastMessageAck?: number | null;
}

interface InboxMessage {
  id: string;
  chatId: string;
  body: string;
  fromMe: boolean;
  timestamp: number;
  type: string;
  ack?: number;
  hasMedia: boolean;
  senderName: string;
  senderPhone: string;
  quotedBody: string | null;
  quotedId: string | null;
  filename: string | null;
  callInfo?: InboxCallInfo | null;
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

  const [activePage, setActivePage] = useState<PageView>('tools');
  const [backendUrl, setBackendUrl] = useState<string>(getInitialBackendUrl);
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
  const [statusMessage, setStatusMessage] = useState('Menghubungkan ke server Socket.IO...');

  // Global scan state
  const [isScanActive, setIsScanActive] = useState(false);
  const [isScanningPaused, setIsScanningPaused] = useState(false);
  const [activeScanType, setActiveScanType] = useState<ScanType>(null);
  const [generalNotice, setGeneralNotice] = useState<Notice | null>(null);

  // Instant scan state
  const [instantInput, setInstantInput] = useState('+6281234567890\n08765432100\n00628111222333');
  const [instantFound, setInstantFound] = useState<string[]>([]);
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
  const [scanProgressText, setScanProgressText] = useState('');
  const [massFound, setMassFound] = useState<string[]>([]);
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
  const [isSending, setIsSending] = useState(false);
  const [sendRows, setSendRows] = useState<BulkSendRow[]>([]);
  const [sendTotal, setSendTotal] = useState(0);
  const [sendDoneCount, setSendDoneCount] = useState(0);
  const [sendNotice, setSendNotice] = useState<Notice | null>(null);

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
  const [showInboxNewChatBar, setShowInboxNewChatBar] = useState(false);
  const [inboxError, setInboxError] = useState('');
  const [inboxSearchQuery, setInboxSearchQuery] = useState('');
  const [inboxFilter, setInboxFilter] = useState<'all' | 'unread' | 'groups' | 'calls'>('all');
  const [inboxCalls, setInboxCalls] = useState<InboxCallLogEntry[]>([]);
  const [inboxLoadingCalls, setInboxLoadingCalls] = useState(false);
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
  const [isRecordingVoice, setIsRecordingVoice] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [inboxMediaMap, setInboxMediaMap] = useState<Record<string, InboxMediaItem>>({});
  const [brokenAvatarMap, setBrokenAvatarMap] = useState<Record<string, boolean>>({});
  const [mobileShowChatPanel, setMobileShowChatPanel] = useState(false);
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
    }
  }, [activePage, isSocketConnected, isWhatsAppReady]);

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

    socket.on('whatsapp_ready', (data: { message?: string }) => {
      setEngineAvailable(true);
      setIsWhatsAppReady(true);
      setQrCodeUrl(null);
      setConnectionLabel('Terhubung');
      setConnectionTone('ready');
      setStatusMessage(data?.message || 'Sesi WhatsApp aktif dan siap memeriksa nomor.');
    });

    socket.on('whatsapp_disconnected', (data: { reason?: string }) => {
      setIsWhatsAppReady(false);
      setQrCodeUrl(null);
      setIsScanActive(false);
      setIsScanningPaused(false);
      setActiveScanType(null);
      setIsSending(false);
      setConnectionLabel('Terputus');
      setConnectionTone('error');
      setStatusMessage(data?.reason || 'Koneksi WhatsApp terputus. Menunggu inisialisasi ulang.');
    });

    socket.on('auth_failure', (data: { message?: string }) => {
      setIsWhatsAppReady(false);
      setIsScanActive(false);
      setActiveScanType(null);
      setGeneralNotice({
        type: 'error',
        text: `Autentikasi WhatsApp gagal: ${data?.message || 'Silakan pindai ulang QR Code.'}`,
      });
    });

    socket.on('mass_scan_started', (data: { message?: string }) => {
      setIsScanActive(true);
      setIsScanningPaused(false);
      setActiveScanType('mass');
      setScanPct(0);
      setScanProgressText(data?.message || 'Pemindaian massal dimulai...');
      setGeneralNotice({ type: 'info', text: data?.message || 'Pemindaian massal dimulai.' });
    });

    socket.on('instant_scan_started', (data: { message?: string }) => {
      setIsScanActive(true);
      setIsScanningPaused(false);
      setActiveScanType('instant');
      setInstantRows([]);
      setInstantFound([]);
      setInstantNotFound([]);
      setInstantNotice({ type: 'info', text: data?.message || 'Pemeriksaan instan dimulai.' });
    });

    socket.on('scan_status', (data: { status?: string; message?: string; type?: ScanType }) => {
      const targetType = data?.type ?? activeScanTypeRef.current;
      if (data?.status === 'paused') {
        setIsScanningPaused(true);
        if (targetType === 'mass') setScanProgressText(data.message || 'Pemindaian dijeda.');
        else setInstantNotice({ type: 'info', text: data.message || 'Pemindaian dijeda.' });
      } else if (data?.status === 'resumed') {
        setIsScanningPaused(false);
        if (targetType === 'mass') setScanProgressText(data.message || 'Pemindaian dilanjutkan.');
        else setInstantNotice({ type: 'info', text: data.message || 'Pemindaian dilanjutkan.' });
      } else if (data?.status === 'cancelled') {
        setIsScanActive(false);
        setIsScanningPaused(false);
        setActiveScanType(null);
        const msg = 'Pemindaian dibatalkan. Hasil yang sudah terkumpul tetap dipertahankan.';
        if (targetType === 'mass') {
          setScanProgressText(msg);
          setGeneralNotice({ type: 'info', text: msg });
        } else {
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
        profilePicUrl?: string | null;
        percentage?: number;
        statusText?: string;
        debug_info?: string;
      }) => {
        setIsScanActive(true);
        setActiveScanType('mass');
        const num = String(data.currentNumber ?? '');
        const pct = Math.min(100, Math.max(0, Number(data.percentage ?? 0)));
        setScanPct(pct);
        setScanProgressText(`${data.statusText || `Memeriksa ${num}`} (${pct.toFixed(0)}%)`);
        setMassRows((prev) => [
          ...prev,
          {
            index: prev.length + 1,
            originalNumber: num,
            waLinkDigits: String(data.formattedNumber ?? '').replace(/[^0-9]/g, ''),
            isRegistered: Boolean(data.isRegistered),
            detail: String(data.debug_info || 'OK'),
            profilePicUrl: getSafeExternalUrl(data.profilePicUrl),
          },
        ]);
        if (data.isRegistered) setMassFound((prev) => [...prev, num]);
        else setMassNotFound((prev) => [...prev, num]);
      },
    );

    socket.on(
      'single_whatsapp_number_result',
      (data: {
        originalNumber?: string;
        formattedNumberForLink?: string;
        isRegistered?: boolean;
        profilePicUrl?: string | null;
        debug_info?: string;
        error?: string | null;
      }) => {
        setIsScanActive(true);
        setActiveScanType('instant');
        const num = String(data.originalNumber ?? '');
        setInstantRows((prev) => [
          ...prev,
          {
            index: prev.length + 1,
            originalNumber: num,
            waLinkDigits: String(data.formattedNumberForLink ?? '').replace(/[^0-9]/g, ''),
            isRegistered: Boolean(data.isRegistered),
            detail: data.error ? String(data.error) : String(data.debug_info || 'OK'),
            profilePicUrl: getSafeExternalUrl(data.profilePicUrl),
          },
        ]);
        if (data.isRegistered) setInstantFound((prev) => [...prev, num]);
        else setInstantNotFound((prev) => [...prev, num]);
      },
    );

    socket.on('scan_complete', (data: { message?: string; type?: ScanType }) => {
      const targetType = data?.type ?? activeScanTypeRef.current;
      if (targetType === 'mass') {
        setScanPct(100);
        setScanProgressText('Pemindaian massal selesai.');
        setGeneralNotice({ type: 'success', text: data?.message || 'Pemindaian massal selesai.' });
      } else {
        setInstantNotice({ type: 'success', text: data?.message || 'Pemeriksaan instan selesai.' });
      }
      setIsScanActive(false);
      setIsScanningPaused(false);
      setActiveScanType(null);
    });

    socket.on('scan_error', (data: { message?: string; type?: ScanType }) => {
      const targetType = data?.type ?? activeScanTypeRef.current;
      const msg = data?.message || 'Terjadi kesalahan pemindaian.';
      if (targetType === 'instant') setInstantNotice({ type: 'error', text: msg });
      else setGeneralNotice({ type: 'error', text: msg });
      setIsScanActive(false);
      setIsScanningPaused(false);
      setActiveScanType(null);
    });

    socket.on(
      'whatsapp_profile_result',
      (data: {
        isRegistered?: boolean;
        profilePicUrl?: string | null;
        formattedNumber?: string;
        error?: string | null;
      }) => {
        if (data?.error) {
          setProfileResult(null);
          setSearchNotice({ type: 'error', text: data.error });
          return;
        }
        setProfilePicBroken(false);
        setSearchNotice(null);
        setProfileResult({
          isRegistered: Boolean(data?.isRegistered),
          profilePicUrl: getSafeExternalUrl(data?.profilePicUrl),
          formattedNumber: String(data?.formattedNumber ?? '').replace(/[^0-9]/g, ''),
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
      }) => {
        const seqIndex = Number(data?.index ?? 0);
        const status: SendStatus =
          data?.status === 'sent' || data?.status === 'failed' || data?.status === 'sending'
            ? data.status
            : 'pending';
        const formatted = String(data?.formattedNumber ?? '').replace(/[^0-9]/g, '');
        setSendRows((prev) => {
          const exists = prev.some((r) => r.index === seqIndex);
          const updated: BulkSendRow = {
            index: seqIndex,
            originalNumber: String(data?.originalNumber ?? ''),
            formattedNumber: formatted,
            status,
            detail: String(data?.detail || ''),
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

    socket.on('inbox_chats', (data: { chats?: InboxChat[]; error?: string }) => {
      setInboxLoadingChats(false);
      setInboxLoadProgress({ percent: 100, message: 'Selesai memuat.', current: 0, total: 0 });
      if (data?.error) {
        setInboxError(data.error);
        return;
      }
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
    });

    socket.on(
      'inbox_messages',
      (data: {
        chatId?: string;
        chat?: InboxChat;
        messages?: InboxMessage[];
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

    socket.on(
      'inbox_media',
      (data: {
        chatId?: string;
        messageId?: string;
        mimetype?: string;
        dataUrl?: string;
        filename?: string | null;
        error?: string;
      }) => {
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

    socket.on('inbox_message_ack', (data: { chatId?: string; messageId?: string; ack?: number }) => {
      const chatId = String(data?.chatId || '');
      const messageId = String(data?.messageId || '');
      const ack = Number(data?.ack);
      if (!chatId || !messageId || !Number.isFinite(ack)) return;
      if (activeChatIdRef.current === chatId) {
        setInboxMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, ack } : m)),
        );
      }
      setInboxChats((prev) =>
        prev.map((c) => {
          if (c.id !== chatId || !c.lastMessageFromMe) return c;
          return { ...c, lastMessageAck: ack };
        }),
      );
    });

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
          lastMessagePreview: safeChat.lastMessagePreview || msg.body || (msg.hasMedia ? '[Media]' : ''),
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

  // Load fixed files metadata when opening fixes page
  useEffect(() => {
    if (activePage !== 'fixes') return;
    fetch('/api/fixed-files')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.files)) setFixedFiles(data.files);
      })
      .catch(() => setFixedFiles([]));
  }, [activePage]);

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
    setMassFound([]);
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
    socketRef.current?.emit('start_bulk_send', {
      numbers: parsedSendNumbers,
      message: trimmedMessage,
    });
  };

  const handleCancelBulkSend = () => {
    socketRef.current?.emit('cancel_bulk_send');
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

  const renderRowsTable = (rows: ScanRow[], showDetail: boolean) => {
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
              {showDetail && <th className="whitespace-nowrap px-3 py-2 text-left font-semibold text-[#86efac]">{t.colDetail}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#103019]">
            {rows.map((row) => {
              const picKey = `${row.index}-${row.originalNumber}`;
              const formattedDigits = row.waLinkDigits || cleanAndFormatNumber(row.originalNumber);
              const galleryIdx = galleryItems.findIndex(
                (item) => item.url === row.profilePicUrl && item.label === row.originalNumber,
              );
              const translatedDetail = showDetail ? translateServerStatus(row.detail, lang) : '';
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
                  <td className={`whitespace-nowrap px-3 py-2 font-semibold ${row.isRegistered ? 'text-[#00ff66]' : 'text-red-400'}`}>
                    {row.isRegistered ? t.statusExists : t.statusNotExists}
                  </td>
                  {showDetail && (
                    <td
                      className="max-w-[220px] truncate px-3 py-2 text-[#a7f3d0]/80"
                      title={translatedDetail}
                    >
                      {translatedDetail}
                    </td>
                  )}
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

  const filteredInboxChats = useMemo(() => {
    const q = inboxSearchQuery.trim().toLowerCase();
    return inboxChats.filter((c) => {
      if (inboxFilter === 'unread' && !(c.unreadCount > 0)) return false;
      if (inboxFilter === 'groups' && !c.isGroup) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phoneDigits.includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q)
      );
    });
  }, [inboxChats, inboxSearchQuery, inboxFilter]);

  const filteredInboxCalls = useMemo(() => {
    const q = inboxSearchQuery.trim().toLowerCase();
    return inboxCalls.filter((c) => {
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || c.phoneDigits.includes(q);
    });
  }, [inboxCalls, inboxSearchQuery]);

  const activeChatPhotoGallery = useMemo<PhotoPreviewItem[]>(() => {
    return inboxMessages
      .filter((m) => m.hasMedia && (m.type === 'image' || m.type === 'sticker'))
      .map((m) => {
        const media = inboxMediaMap[m.id];
        if (!media?.dataUrl) return null;
        return {
          url: media.dataUrl,
          label: m.fromMe ? t.inboxYou : m.senderName || activeChatInfo?.name || t.inboxChatPhoto,
          subtitle: m.body || formatMessageTime(m.timestamp),
          waLinkDigits: m.senderPhone || activeChatInfo?.phoneDigits || undefined,
          allowDataImage: true,
        } as PhotoPreviewItem;
      })
      .filter((item): item is PhotoPreviewItem => item !== null);
  }, [inboxMessages, inboxMediaMap, activeChatInfo, t.inboxYou, t.inboxChatPhoto]);

  const handleRefreshInboxChats = () => {
    if (!socketRef.current || !isSocketConnected || !isWhatsAppReady) return;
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

  const handleAttachFileSelect = (kind: AttachmentKind, files: FileList | null) => {
    setShowAttachMenu(false);
    const file = files?.[0];
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setInboxError(t.inboxMediaTooLarge);
      return;
    }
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
      const mimetype = (file.type || fallbackMime).split(';')[0].trim().toLowerCase();
      setStagedAttachment({
        kind,
        mimetype,
        base64Data,
        previewUrl:
          kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'voice' ? result : null,
        filename: file.name,
        sizeBytes: file.size,
      });
    };
    reader.readAsDataURL(file);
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

  const renderAckIcon = (ack?: number | null, compact = false) => {
    const val = typeof ack === 'number' ? ack : 1;
    const cls = compact ? 'h-[15px] w-[15px]' : 'h-[14px] w-[14px]';
    if (val < 0) {
      return (
        <span title={t.inboxAckFailed} className="inline-flex shrink-0 items-center text-red-400">
          <AlertCircle className={cls} />
        </span>
      );
    }
    if (val === 0) {
      return (
        <span title={t.inboxAckPending} className="inline-flex shrink-0 items-center text-[#8696a0]">
          <Clock className={compact ? 'h-[13px] w-[13px]' : 'h-[12px] w-[12px]'} />
        </span>
      );
    }
    if (val === 1) {
      return (
        <span title={t.inboxAckSent} className="inline-flex shrink-0 items-center text-[#8696a0]">
          <Check className={cls} />
        </span>
      );
    }
    if (val === 2) {
      return (
        <span title={t.inboxAckDelivered} className="inline-flex shrink-0 items-center text-[#8696a0]">
          <CheckCheck className={cls} />
        </span>
      );
    }
    return (
      <span title={t.inboxAckRead} className="inline-flex shrink-0 items-center text-[#53bdeb]">
        <CheckCheck className={cls} />
      </span>
    );
  };

  return (
    <div className="relative min-h-screen bg-[#18181b] text-[#d1fae5]">
      <div className="relative z-10 flex min-h-screen flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 border-b border-[#184a27] bg-[#040c06]/95 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
            <span className="whitespace-nowrap text-base font-bold tracking-wider text-[#00ff66]">
              {t.brand}
            </span>

            <nav className="flex items-center gap-1 rounded-lg border border-[#184a27] bg-[#07150a] p-1" aria-label={t.navAria}>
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

            <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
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
              <span className="hidden text-xs text-[#6ee7a0] tabular-nums sm:inline">
                {t.online}: {onlineCount}
              </span>
              {!isAppInstalled && (
                <button
                  type="button"
                  onClick={handleInstallClick}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00ff66] px-3 py-1.5 text-xs font-bold text-[#031207] transition-colors hover:bg-[#34ff85]"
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
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1e5c31] bg-[#081a0c] px-3 py-1.5 text-xs font-medium text-[#86efac] transition-colors hover:border-[#00ff66] hover:text-[#00ff66]"
              >
                <Server className="h-3.5 w-3.5" />
                {t.serverUrl}
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6">
          {activePage === 'tools' ? (
            <div className="space-y-6">
              {/* Bar Status Koneksi & QR Code */}
              <section className="matrix-panel rounded-xl p-5">
                <div className="flex flex-col items-start gap-5 md:flex-row md:items-center">
                  <div className="flex h-36 w-36 shrink-0 flex-col items-center justify-center rounded-lg border border-[#1d5b30] bg-[#040c06] p-2.5 text-center">
                    {qrCodeUrl && !qrBroken ? (
                      <img
                        src={qrCodeUrl}
                        alt={t.qrAlt}
                        referrerPolicy="no-referrer"
                        onError={() => setQrBroken(true)}
                        className="h-full w-full rounded bg-white p-1 object-contain"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-[#4ade80]/70">
                        <QrCode className="h-9 w-9 text-[#00ff66]/70" />
                        <span className="text-[11px] leading-snug">
                          {isWhatsAppReady
                            ? t.qrConnected
                            : engineAvailable === false
                              ? t.qrNeedLocal
                              : t.qrWaiting}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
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

                    <div className="flex flex-wrap items-center gap-2 pt-1">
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
                            onClick={() => setActivePage('fixes')}
                            className={`whitespace-nowrap rounded-lg px-4 py-2 text-xs font-bold transition-colors ${
                              backendUrl !== 'http://localhost:3000'
                                ? 'border border-[#1e5c31] bg-[#081a0c] text-[#86efac] hover:border-[#00ff66] hover:text-[#00ff66]'
                                : 'bg-[#00ff66] text-[#031207] hover:bg-[#34ff85]'
                            }`}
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
                            onClick={() => socketRef.current?.emit('request_new_qr')}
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
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                {/* Kolom Kiri: Profil + Generator Lokal + Generator Internasional */}
                <div className="space-y-6 lg:col-span-5">
                  {/* Pencarian Info Profil WhatsApp */}
                  <section className="matrix-panel rounded-xl p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-bold text-[#00ff66]">{t.profileTitle}</h2>
                      <p className="mt-1 text-xs text-[#6ee7a0]/75">
                        {t.profileSubtitle}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2.5 sm:flex-row">
                      <input
                        type="text"
                        value={searchPhone}
                        onChange={(e) => setSearchPhone(sanitizePrefixInput(e.target.value, true))}
                        placeholder="+6281234567890"
                        className="matrix-input flex-1 rounded-lg px-3 py-2 text-sm tabular-nums"
                      />
                      <button
                        type="button"
                        disabled={!isSocketConnected || !isWhatsAppReady}
                        onClick={handleProfileSearch}
                        className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00ff66] px-4 py-2 text-xs font-bold text-[#031207] hover:bg-[#34ff85] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Search className="h-3.5 w-3.5" />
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
                      <div className="flex items-center gap-4 rounded-lg border border-[#1a522b] bg-[#040c06] p-4">
                        {profileResult.profilePicUrl && !profilePicBroken ? (
                          <button
                            type="button"
                            onClick={() =>
                              openPhotoPreview(
                                [
                                  {
                                    url: profileResult.profilePicUrl as string,
                                    label: `+${profileResult.formattedNumber}`,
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
                              className="h-14 w-14 rounded-full border border-[#00ff66]/40 object-cover transition group-hover:scale-105 group-hover:border-[#00ff66]"
                            />
                          </button>
                        ) : (
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-[#1d5b30] bg-[#0a1d0e] text-[10px] text-[#6ee7a0]">
                            {t.noPhoto}
                          </div>
                        )}
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-semibold text-[#ecfdf5] tabular-nums">
                            +{profileResult.formattedNumber}
                          </p>
                          <p className={`text-xs font-semibold ${profileResult.isRegistered ? 'text-[#00ff66]' : 'text-red-400'}`}>
                            {profileResult.isRegistered ? t.registered : t.notRegistered}
                          </p>
                          {profileResult.formattedNumber && (
                            <a
                              href={`https://wa.me/${profileResult.formattedNumber}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-[#4ade80] hover:underline"
                            >
                              {t.openWaMe}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Generator Nomor Lokal (Indonesia) */}
                  <section className="matrix-panel rounded-xl p-5 space-y-4">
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

                  {/* Generator Nomor Internasional */}
                  <section className="matrix-panel rounded-xl p-5 space-y-4">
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

                {/* Kolom Kanan: Pemeriksa Instan + Pemeriksa File Massal (.txt) */}
                <div className="space-y-6 lg:col-span-7">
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
                        disabled={!(isScanActive && activeScanType === 'instant') || isScanningPaused}
                        onClick={() => socketRef.current?.emit('pause_scan')}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-2 text-xs font-medium text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        {t.pause}
                      </button>
                      <button
                        type="button"
                        disabled={!(isScanActive && activeScanType === 'instant') || !isScanningPaused}
                        onClick={() => socketRef.current?.emit('resume_scan')}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-[#00ff66]/50 bg-[#052611] px-3 py-2 text-xs font-medium text-[#86efac] disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Play className="h-3.5 w-3.5" />
                        {t.resume}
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
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#00ff66]">{t.found} ({instantFound.length})</span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => copyText('inst-f', instantFound.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                            >
                              {copiedKey === 'inst-f' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'inst-f' ? t.copied : t.copy}
                            </button>
                            <button
                              type="button"
                              onClick={() => instantFound.length > 0 && downloadTextFile('wa_ditemukan_instan.txt', instantFound.join('\n'))}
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
                          value={instantFound.join('\n')}
                          placeholder={t.registeredPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-red-400">{t.notFound} ({instantNotFound.length})</span>
                          <div className="flex items-center gap-2.5">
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
                              onClick={() => instantNotFound.length > 0 && downloadTextFile('wa_tidak_ditemukan_instan.txt', instantNotFound.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:underline"
                            >
                              <Download className="h-3 w-3" />
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={instantNotFound.join('\n')}
                          placeholder={t.notRegisteredPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>
                    </div>

                    {instantRows.length > 0 && renderRowsTable(instantRows, true)}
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
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[#0d2814]">
                          <div className="h-2 bg-[#00ff66] transition-all" style={{ width: `${scanPct}%` }} />
                        </div>
                        <p className="text-xs text-[#86efac] tabular-nums">{scanProgressText}</p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={!(isScanActive && activeScanType === 'mass') || isScanningPaused}
                            onClick={() => socketRef.current?.emit('pause_scan')}
                            className="whitespace-nowrap rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-1.5 text-xs font-medium text-amber-200 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {t.pause}
                          </button>
                          <button
                            type="button"
                            disabled={!(isScanActive && activeScanType === 'mass') || !isScanningPaused}
                            onClick={() => socketRef.current?.emit('resume_scan')}
                            className="whitespace-nowrap rounded-lg border border-[#00ff66]/50 bg-[#052611] px-3 py-1.5 text-xs font-medium text-[#86efac] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {t.continueBtn}
                          </button>
                          <button
                            type="button"
                            disabled={!(isScanActive && activeScanType === 'mass')}
                            onClick={() => socketRef.current?.emit('cancel_scan')}
                            className="whitespace-nowrap rounded-lg border border-red-500/50 bg-red-950/60 px-3 py-1.5 text-xs font-medium text-red-200 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {t.cancel}
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#00ff66]">{t.found} ({massFound.length})</span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() => copyText('mass-f', massFound.join('\n'))}
                              className="inline-flex items-center gap-1 text-[#86efac] hover:text-[#00ff66]"
                            >
                              {copiedKey === 'mass-f' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                              {copiedKey === 'mass-f' ? t.copied : t.copy}
                            </button>
                            <button
                              type="button"
                              onClick={() => massFound.length > 0 && downloadTextFile('wa_ditemukan_massal.txt', massFound.join('\n'))}
                              className="text-[#00ff66] hover:underline"
                            >
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={massFound.join('\n')}
                          placeholder={t.registeredPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-red-400">{t.notFound} ({massNotFound.length})</span>
                          <div className="flex items-center gap-2.5">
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
                              onClick={() => massNotFound.length > 0 && downloadTextFile('wa_tidak_ditemukan_massal.txt', massNotFound.join('\n'))}
                              className="text-[#86efac] hover:underline"
                            >
                              {t.download}
                            </button>
                          </div>
                        </div>
                        <textarea
                          rows={5}
                          readOnly
                          value={massNotFound.join('\n')}
                          placeholder={t.notRegisteredPlaceholder}
                          className="matrix-input w-full rounded-lg p-3 text-xs tabular-nums"
                        />
                      </div>
                    </div>

                    {massRows.length > 0 && renderRowsTable(massRows, true)}
                  </section>
                </div>
              </div>
            </div>
          ) : activePage === 'send' ? (
            /* Tab Kirim Pesan Berurutan (Maks. 10 Nomor) */
            <div className="space-y-6">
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

                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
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
                      disabled={isSending}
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
                    <p className="text-[11px] text-[#6ee7a0]/70">
                      {t.sendDelayNote}
                    </p>
                  </div>
                </div>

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
                                        : 'text-[#6ee7a0]/70'
                                }`}
                              >
                                {row.status === 'sent'
                                  ? t.sendSent
                                  : row.status === 'failed'
                                    ? t.sendFailed
                                    : row.status === 'sending'
                                      ? t.sendSending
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
              </section>
            </div>
          ) : activePage === 'inbox' ? (
            /* Halaman Pesan Masuk — Tampilan Autentik WhatsApp Web Dark Mode */
            <div className="space-y-2.5">
              {inboxError && (
                <div className="rounded-lg border border-red-500/40 bg-[#2c1518] px-4 py-2.5 text-xs text-red-200">
                  {inboxError}
                </div>
              )}

              <div className="wa-web-shell relative h-[calc(100vh-8rem)] min-h-[520px] max-h-[calc(100vh-7.5rem)] overflow-hidden rounded-xl border border-[#222e35] shadow-2xl lg:h-[calc(100vh-7rem)] lg:min-h-[580px] lg:max-h-[calc(100vh-7rem)]">
                {/* Full WhatsApp Web Loading Screen sampai semua data selesai diproses */}
                {isWhatsAppReady && inboxLoadingChats && (
                  <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#111b21] px-6 text-center">
                    <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[#202c33] text-[#00a884]">
                      <MessageSquare className="h-8 w-8" />
                    </div>
                    <h2 className="text-lg font-medium text-[#e9edef]">{t.inboxLoadingTitle}</h2>
                    <p className="mt-2 text-xs text-[#8696a0]">{translateServerStatus(inboxLoadProgress.message, lang)}</p>
                    <div className="mt-5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[#233138]">
                      <div
                        className="h-full rounded-full bg-[#00a884] transition-all duration-300"
                        style={{ width: `${Math.max(6, inboxLoadProgress.percent)}%` }}
                      />
                    </div>
                    <p className="mt-2.5 text-[11px] font-medium text-[#00a884] tabular-nums">
                      {Math.max(6, inboxLoadProgress.percent)}%
                      {inboxLoadProgress.total > 0
                        ? ` · ${inboxLoadProgress.current}/${inboxLoadProgress.total} ${t.inboxChatUnit}`
                        : ''}
                    </p>
                  </div>
                )}

                <div className="grid h-full min-h-0 grid-cols-1 overflow-hidden lg:grid-cols-[360px_1fr]">
                  {/* Sidebar Kiri Ala WhatsApp Web */}
                  <aside
                    className={`${
                      mobileShowChatPanel ? 'hidden lg:flex' : 'flex'
                    } h-full min-h-0 flex-col overflow-hidden border-b border-[#222e35] bg-[#111b21] lg:border-b-0 lg:border-r`}
                  >
                    {/* Header Sidebar (#202c33) */}
                    <div className="flex h-[59px] shrink-0 items-center justify-between gap-2 bg-[#202c33] px-4">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-[#111b21]">
                          <MessageSquare className="h-4.5 w-4.5" />
                        </div>
                        <h2 className="truncate text-[16px] font-semibold text-[#e9edef]">{t.inboxChatHeading}</h2>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setShowInboxNewChatBar((v) => !v)}
                          title={t.inboxStartPhoneTitle}
                          className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
                            showInboxNewChatBar
                              ? 'bg-[#2a3942] text-[#00a884]'
                              : 'text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef]'
                          }`}
                        >
                          <UserPlus className="h-[18px] w-[18px]" />
                        </button>
                        <button
                          type="button"
                          onClick={handleRefreshInboxChats}
                          disabled={!isSocketConnected || !isWhatsAppReady || inboxLoadingChats}
                          title={t.inboxRefreshTitle}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#e9edef] disabled:opacity-40"
                        >
                          <RefreshCw className={`h-[18px] w-[18px] ${inboxLoadingChats ? 'animate-spin' : ''}`} />
                        </button>
                        <a
                          href="https://web.whatsapp.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          title={t.inboxOpenWebTitle}
                          className="flex h-9 w-9 items-center justify-center rounded-full text-[#aebac1] transition hover:bg-[#2a3942] hover:text-[#00a884]"
                        >
                          <ExternalLink className="h-[18px] w-[18px]" />
                        </a>
                      </div>
                    </div>

                    {/* Panel Pencarian & Filter Ala WhatsApp Web */}
                    <div className="space-y-2 border-b border-[#222e35] bg-[#111b21] px-3 py-2">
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

                      <div className="relative flex items-center rounded-lg bg-[#202c33]">
                        <Search className="pointer-events-none ml-3 h-4 w-4 shrink-0 text-[#8696a0]" />
                        <input
                          type="text"
                          value={inboxSearchQuery}
                          onChange={(e) => setInboxSearchQuery(e.target.value)}
                          placeholder={t.inboxSearchPlaceholder}
                          className="w-full bg-transparent px-3 py-1.5 text-[13px] text-[#e9edef] placeholder-[#8696a0] focus:outline-none"
                        />
                        {inboxSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setInboxSearchQuery('')}
                            className="mr-2 text-[#8696a0] hover:text-[#e9edef]"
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
                              }}
                              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[12px] font-medium transition ${
                                active
                                  ? 'bg-[#0a332c] text-[#00a884]'
                                  : 'bg-[#202c33] text-[#8696a0] hover:bg-[#2a3942] hover:text-[#e9edef]'
                              }`}
                            >
                              {tab.id === 'calls' && <Phone className="h-3 w-3" />}
                              {tab.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Daftar Percakapan / Log Panggilan */}
                    <div className="wa-scroll min-h-0 flex-1 overflow-y-auto bg-[#111b21]">
                      {!isWhatsAppReady ? (
                        <div className="flex flex-col items-center justify-center gap-2 p-8 text-center text-[13px] text-[#8696a0]">
                          <QrCode className="h-8 w-8 text-[#00a884]/70" />
                          <p>
                            {t.inboxNeedQrPrefix}{' '}
                            <strong className="text-[#e9edef]">{t.navTools}</strong> {t.inboxNeedQrSuffix}
                          </p>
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
                                    alt={call.name}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setBrokenAvatarMap((prev) => ({ ...prev, [call.chatId]: true }))
                                    }
                                    className="h-[49px] w-[49px] shrink-0 rounded-full object-cover"
                                  />
                                ) : (
                                  <div className="flex h-[49px] w-[49px] shrink-0 items-center justify-center rounded-full bg-[#6a7175]/35 text-[15px] font-medium text-[#d1d7db]">
                                    {getAvatarInitials(call.name)}
                                  </div>
                                )}
                                <div className="flex h-full min-w-0 flex-1 flex-col justify-center border-b border-[#222e35] pr-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className={`truncate text-[15px] font-normal ${
                                        call.isMissed ? 'text-[#f15c6d]' : 'text-[#e9edef]'
                                      }`}
                                    >
                                      {call.name}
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
                      ) : filteredInboxChats.length === 0 ? (
                        <div className="p-8 text-center text-[13px] text-[#8696a0]">
                          {t.inboxNoChats}
                        </div>
                      ) : (
                        filteredInboxChats.map((chat) => {
                          const isActive = chat.id === activeChatId;
                          const avatarBroken = brokenAvatarMap[chat.id];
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
                                  alt={chat.name}
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setBrokenAvatarMap((prev) => ({ ...prev, [chat.id]: true }))
                                  }
                                  className="h-[49px] w-[49px] shrink-0 rounded-full object-cover"
                                />
                              ) : (
                                <div className="flex h-[49px] w-[49px] shrink-0 items-center justify-center rounded-full bg-[#6a7175]/35 text-[15px] font-medium text-[#d1d7db]">
                                  {getAvatarInitials(chat.name)}
                                </div>
                              )}
                              <div className="flex h-full min-w-0 flex-1 flex-col justify-center border-b border-[#222e35] pr-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate text-[15px] font-normal text-[#e9edef]">
                                    {chat.name}
                                  </span>
                                  <span
                                    className={`shrink-0 text-[11px] tabular-nums ${
                                      chat.unreadCount > 0 ? 'text-[#00a884]' : 'text-[#8696a0]'
                                    }`}
                                  >
                                    {formatChatTimestamp(chat.timestamp)}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex items-center justify-between gap-2">
                                  <p className="inline-flex min-w-0 items-center gap-1 truncate text-[13px] text-[#8696a0]">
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
                        })
                      )}
                    </div>
                  </aside>

                  {/* Panel Percakapan Kanan Ala WhatsApp Web */}
                  <section
                    className={`${
                      mobileShowChatPanel ? 'flex' : 'hidden lg:flex'
                    } h-full min-h-0 flex-col overflow-hidden bg-[#222e35]`}
                  >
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
                        <p className="mt-6 text-[11px] text-[#667781]">
                          {t.inboxIframeNote}
                        </p>
                      </div>
                    ) : (
                      <>
                        {/* Header Chat (#202c33) */}
                        <div className="flex h-[59px] shrink-0 items-center justify-between gap-3 bg-[#202c33] px-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <button
                              type="button"
                              onClick={() => setMobileShowChatPanel(false)}
                              className="rounded-full p-1.5 text-[#aebac1] hover:bg-[#2a3942] lg:hidden"
                              aria-label={t.inboxBackToList}
                            >
                              <ChevronLeft className="h-5 w-5" />
                            </button>
                            {activeChatInfo.profilePicUrl && !brokenAvatarMap[activeChatInfo.id] ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openPhotoPreview(
                                    [
                                      {
                                        url: activeChatInfo.profilePicUrl as string,
                                        label: activeChatInfo.name,
                                        subtitle: activeChatInfo.phoneDigits
                                          ? `+${activeChatInfo.phoneDigits}`
                                          : activeChatInfo.isGroup
                                            ? t.inboxGroup
                                            : t.inboxContact,
                                        waLinkDigits: activeChatInfo.phoneDigits || undefined,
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
                                  alt={activeChatInfo.name}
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
                                {getAvatarInitials(activeChatInfo.name)}
                              </div>
                            )}
                            <div className="min-w-0">
                              <h3 className="truncate text-[15px] font-medium text-[#e9edef]">
                                {activeChatInfo.name}
                              </h3>
                              {activeChatInfo.phoneDigits ? (
                                <a
                                  href={`https://wa.me/${activeChatInfo.phoneDigits}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[12px] text-[#8696a0] hover:text-[#00a884] hover:underline tabular-nums"
                                >
                                  +{activeChatInfo.phoneDigits}
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              ) : (
                                <p className="text-[12px] text-[#8696a0]">
                                  {activeChatInfo.isGroup ? t.inboxGroup : t.inboxContact}
                                </p>
                              )}
                            </div>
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
                              className="flex h-9 w-9 items-center justify-center rounded-full text-[#aebac1] hover:bg-[#2a3942] hover:text-[#e9edef] disabled:opacity-40"
                              title={t.inboxReloadMessages}
                            >
                              <RefreshCw className={`h-[18px] w-[18px] ${inboxLoadingMessages ? 'animate-spin' : ''}`} />
                            </button>
                          </div>
                        </div>

                        {/* Area Riwayat Pesan dengan Wallpaper Gelap WhatsApp Web */}
                        <div className="wa-chat-wallpaper wa-scroll relative min-h-0 flex-1 space-y-1.5 overflow-y-auto px-4 py-4 sm:px-10">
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
                            inboxMessages.map((msg, idx) => {
                              const media = inboxMediaMap[msg.id];
                              const isCallLog = msg.type === 'call_log';
                              const isSticker = msg.type === 'sticker';
                              const isImageType = msg.hasMedia && (msg.type === 'image' || msg.type === 'sticker');
                              const isVideoType = msg.hasMedia && msg.type === 'video';
                              const isAudioType = msg.hasMedia && (msg.type === 'audio' || msg.type === 'ptt');
                              const isDocType = msg.hasMedia && msg.type === 'document';
                              const imgGalleryIndex = media?.dataUrl
                                ? activeChatPhotoGallery.findIndex((item) => item.url === media.dataUrl)
                                : -1;
                              const dateLabel = formatMessageDateLabel(msg.timestamp);
                              const prevDateLabel =
                                idx > 0 ? formatMessageDateLabel(inboxMessages[idx - 1].timestamp) : '';
                              const showDateDivider = Boolean(dateLabel && dateLabel !== prevDateLabel);
                              const callInfo = msg.callInfo || {
                                isVideo: false,
                                isMissed: false,
                                isOutgoing: msg.fromMe,
                                durationSec: 0,
                              };
                              const callDuration = formatCallDuration(callInfo.durationSec);

                              return (
                                <div key={msg.id} className="space-y-1.5">
                                  {showDateDivider && (
                                    <div className="flex justify-center py-2">
                                      <span className="rounded-lg bg-[#182229] px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-[#8696a0] shadow-sm">
                                        {dateLabel}
                                      </span>
                                    </div>
                                  )}
                                  <div className={`flex ${msg.fromMe ? 'justify-end' : 'justify-start'}`}>
                                    <div
                                      className={`group relative max-w-[85%] rounded-lg px-2.5 py-1.5 text-[13.5px] leading-[19px] sm:max-w-[68%] ${
                                        isSticker && media?.dataUrl
                                          ? 'bg-transparent px-1 py-1 text-[#e9edef]'
                                          : msg.fromMe
                                            ? 'rounded-tr-none bg-[#005c4b] text-[#e9edef] shadow-sm'
                                            : 'rounded-tl-none bg-[#202c33] text-[#e9edef] shadow-sm'
                                      }`}
                                    >
                                      {!msg.fromMe && (msg.senderName || msg.senderPhone) && activeChatInfo.isGroup && (
                                        <p className="mb-0.5 text-[12px] font-semibold text-[#53bdeb]">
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

                                      {/* Foto / Stiker */}
                                      {isImageType && (
                                        <div className="mb-1">
                                          {media?.dataUrl ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                openPhotoPreview(
                                                  activeChatPhotoGallery.length > 0
                                                    ? activeChatPhotoGallery
                                                    : [
                                                        {
                                                          url: media.dataUrl as string,
                                                          label: msg.fromMe
                                                            ? t.inboxYou
                                                            : msg.senderName || activeChatInfo.name,
                                                          subtitle:
                                                            msg.body ||
                                                            (isSticker ? t.inboxSticker : formatMessageTime(msg.timestamp)),
                                                          waLinkDigits:
                                                            msg.senderPhone ||
                                                            activeChatInfo.phoneDigits ||
                                                            undefined,
                                                          allowDataImage: true,
                                                        },
                                                      ],
                                                  imgGalleryIndex >= 0 ? imgGalleryIndex : 0,
                                                )
                                              }
                                              className="block cursor-zoom-in overflow-hidden rounded-md"
                                              title={t.inboxZoomPhoto}
                                            >
                                              <img
                                                src={media.dataUrl}
                                                alt={msg.body || (isSticker ? t.inboxSticker : t.inboxChatPhoto)}
                                                className={
                                                  isSticker
                                                    ? 'h-36 w-36 bg-transparent object-contain drop-shadow-md'
                                                    : 'max-h-72 max-w-full rounded-md object-contain'
                                                }
                                              />
                                            </button>
                                          ) : media?.loading ? (
                                            <div className="flex items-center gap-2 rounded-md bg-black/25 px-3 py-2 text-[12px] text-[#d1d7db]">
                                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00a884]" />
                                              {isSticker ? t.inboxLoadingSticker : t.inboxLoadingPhoto}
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
                                          {media?.error && (
                                            <p className="mt-1 text-[11px] text-red-300">{media.error}</p>
                                          )}
                                        </div>
                                      )}

                                      {/* Video */}
                                      {isVideoType && (
                                        <div className="mb-1">
                                          {media?.dataUrl ? (
                                            <div className="space-y-1">
                                              <video
                                                src={media.dataUrl}
                                                controls
                                                preload="metadata"
                                                className="max-h-72 max-w-full rounded-md bg-black"
                                              />
                                              <a
                                                href={media.dataUrl}
                                                download={media.filename || `video-${msg.timestamp}.mp4`}
                                                className="inline-flex items-center gap-1 text-[11px] text-[#53bdeb] hover:underline"
                                              >
                                                <Download className="h-3 w-3" />
                                                {t.inboxDownloadVideo}
                                              </a>
                                            </div>
                                          ) : media?.loading ? (
                                            <div className="flex items-center gap-2 rounded-md bg-black/25 px-3 py-2 text-[12px] text-[#d1d7db]">
                                              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#00a884]" />
                                              {t.inboxDownloadingVideo}
                                            </div>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => handleRequestMedia(msg)}
                                              className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-3 py-2 text-[12px] font-medium text-[#e9edef] hover:bg-black/35"
                                            >
                                              <Film className="h-3.5 w-3.5 text-[#00a884]" />
                                              {media?.error ? t.inboxReloadVideo : t.inboxLoadVideo}
                                            </button>
                                          )}
                                          {media?.error && (
                                            <p className="mt-1 text-[11px] text-red-300">{media.error}</p>
                                          )}
                                        </div>
                                      )}

                                      {/* Audio / Pesan Suara */}
                                      {isAudioType && (
                                        <div className="mb-1">
                                          {media?.dataUrl ? (
                                            <audio src={media.dataUrl} controls className="max-w-full" />
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() => handleRequestMedia(msg)}
                                              disabled={media?.loading}
                                              className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-3 py-1.5 text-[12px] text-[#e9edef] hover:bg-black/35 disabled:opacity-50"
                                            >
                                              <Play className="h-3.5 w-3.5 text-[#00a884]" />
                                              {media?.loading ? t.inboxLoadingAudio : t.inboxPlayAudio}
                                            </button>
                                          )}
                                          {media?.error && (
                                            <p className="mt-1 text-[11px] text-red-300">{media.error}</p>
                                          )}
                                        </div>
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
                                              className="inline-flex items-center gap-1.5 rounded-md bg-black/25 px-3 py-1.5 text-[12px] text-[#e9edef] hover:bg-black/35 disabled:opacity-50"
                                            >
                                              <Download className="h-3.5 w-3.5 text-[#00a884]" />
                                              {media?.loading
                                                ? t.inboxDownloadingDoc
                                                : msg.filename || t.inboxDownloadDoc}
                                            </button>
                                          )}
                                        </div>
                                      )}

                                      {!isCallLog && msg.body && (
                                        <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                                      )}

                                      <div
                                        className={`mt-0.5 flex items-center justify-end gap-2 text-[11px] text-[#ffffff99] ${
                                          isSticker && media?.dataUrl
                                            ? 'rounded-full bg-[#182229]/85 px-2 py-0.5'
                                            : ''
                                        }`}
                                      >
                                        {!isCallLog && (
                                          <button
                                            type="button"
                                            onClick={() => setInboxReplyTarget(msg)}
                                            className="inline-flex items-center gap-0.5 text-[#ffffff99] opacity-0 transition group-hover:opacity-100 hover:text-[#e9edef] focus:opacity-100"
                                            title={t.inboxReplyThis}
                                          >
                                            <Reply className="h-3 w-3" />
                                            {t.inboxReply}
                                          </button>
                                        )}
                                        <span className="inline-flex items-center gap-0.5 tabular-nums">
                                          {formatMessageTime(msg.timestamp)}
                                          {msg.fromMe && !isCallLog && renderAckIcon(msg.ack ?? 1)}
                                        </span>
                                      </div>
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
                          className="relative shrink-0 space-y-2 bg-[#202c33] px-4 py-2.5"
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
                            <div className="flex items-center justify-between gap-3 rounded-lg border border-[#2f3d45] bg-[#182229] px-3 py-2">
                              <div className="flex min-w-0 items-center gap-3">
                                {stagedAttachment.kind === 'image' && stagedAttachment.previewUrl ? (
                                  <img
                                    src={stagedAttachment.previewUrl}
                                    alt={stagedAttachment.filename}
                                    className="h-12 w-12 shrink-0 rounded object-cover"
                                  />
                                ) : stagedAttachment.kind === 'video' && stagedAttachment.previewUrl ? (
                                  <video
                                    src={stagedAttachment.previewUrl}
                                    className="h-12 w-16 shrink-0 rounded bg-black object-cover"
                                  />
                                ) : (stagedAttachment.kind === 'audio' || stagedAttachment.kind === 'voice') &&
                                  stagedAttachment.previewUrl ? (
                                  <audio
                                    src={stagedAttachment.previewUrl}
                                    controls
                                    className="h-9 max-w-[230px] shrink-0"
                                  />
                                ) : (
                                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#00a884]/20 text-[#00a884]">
                                    <FileText className="h-5 w-5" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="truncate text-[13px] font-medium text-[#e9edef]">
                                    {stagedAttachment.filename}
                                  </p>
                                  <p className="text-[11px] text-[#8696a0] tabular-nums">
                                    {(stagedAttachment.sizeBytes / 1024).toFixed(1)} KB · {stagedAttachment.mimetype}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setStagedAttachment(null)}
                                className="shrink-0 rounded-full p-1 text-[#8696a0] hover:bg-[#2a3942] hover:text-[#e9edef]"
                                title={t.inboxCancelMedia}
                                aria-label={t.inboxCancelMedia}
                              >
                                <X className="h-4 w-4" />
                              </button>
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
                            <div className="flex items-end gap-2">
                              <button
                                type="button"
                                onClick={() => setShowAttachMenu((v) => !v)}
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
                                rows={1}
                                value={inboxReplyText}
                                onChange={(e) => setInboxReplyText(e.target.value)}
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
          ) : (
            /* Halaman Terpisah: Kode Perbaikan */
            <div className="space-y-6">
              <section className="matrix-panel rounded-xl p-6">
                <h2 className="text-lg font-bold text-[#00ff66]">{t.fixesRunTitle}</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#a7f3d0]/85">
                  {t.fixesRunIntro}
                </p>
                <div className="mt-4 rounded-lg border border-[#1a522b] bg-[#040c06] p-4 text-xs leading-relaxed text-[#00ff66]">
                  <div>$ npm run setup</div>
                  <div>$ npm start</div>
                </div>
                <p className="mt-3 text-xs leading-relaxed text-[#6ee7a0]/85">
                  {t.fixesStandaloneIntro}
                </p>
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
