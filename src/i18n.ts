export type Lang = 'id' | 'en';

export const LANG_STORAGE_KEY = 'wa_tool_lang';

export function getInitialLang(): Lang {
  if (typeof window === 'undefined') return 'id';
  const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
  return saved === 'en' ? 'en' : 'id';
}

export interface TranslationDict {
  brand: string;
  navAria: string;
  navTools: string;
  navSend: string;
  navInbox: string;
  navFixes: string;
  online: string;
  installPc: string;
  serverUrl: string;
  qrAlt: string;
  qrConnected: string;
  qrNeedLocal: string;
  qrWaiting: string;
  waStatusLabel: string;
  useLocalhost: string;
  openFixes: string;
  connectLocal: string;
  refreshQr: string;
  linkMethodQr: string;
  linkMethodPhone: string;
  pairingPhoneLabel: string;
  pairingPhonePlaceholder: string;
  pairingGetCode: string;
  pairingGettingCode: string;
  pairingRefreshCode: string;
  pairingRefreshingCode: string;
  pairingOver5MinHint: string;
  pairingTimerLabel: (sec: number) => string;
  pairingCodeLabel: string;
  pairingStepsHint: string;
  pairingInvalidPhone: string;
  pairingNeedLocalHint: string;
  logout: string;
  logoutTitle: string;
  logoutDesc: string;
  destroySession: string;
  destroyTitle: string;
  destroyDesc: string;
  clearCache: string;
  clearCacheTitle: string;
  clearCacheDesc: string;
  clearCacheBtn: string;
  profileTitle: string;
  profileSubtitle: string;
  search: string;
  noPhoto: string;
  registered: string;
  notRegistered: string;
  openWaMe: string;
  viewPhoto: string;
  localGenTitle: string;
  localGenSubtitle: string;
  prefixLabel: string;
  hlrLabel: string;
  startFrom: string;
  endAt: string;
  prefixPreview: string;
  hlrEstimate: string;
  simulation: string;
  generate: string;
  copy: string;
  copied: string;
  clear: string;
  output: string;
  sendToChecker: string;
  localOutputPlaceholder: string;
  noNumbersToDownload: string;
  hlrMapTitle: string;
  searchProvince: string;
  intGenTitle: string;
  intGenSubtitle: string;
  countryCode: string;
  country: string;
  other: string;
  intOutputPlaceholder: string;
  countryMapTitle: string;
  searchCountry: string;
  instantTitle: string;
  instantSubtitle: string;
  checkOnWa: string;
  formatValidate: string;
  pause: string;
  resume: string;
  continueBtn: string;
  stop: string;
  cancel: string;
  formatResultTitle: string;
  colNo: string;
  colOriginal: string;
  colValidation: string;
  colLink: string;
  colPhone: string;
  colStatus: string;
  colDetail: string;
  colPhoto: string;
  valid: string;
  invalid: string;
  found: string;
  foundWithPhoto: string;
  foundWithoutPhoto: string;
  notFound: string;
  download: string;
  registeredPlaceholder: string;
  registeredWithPhotoPlaceholder: string;
  registeredWithoutPhotoPlaceholder: string;
  notRegisteredPlaceholder: string;
  statusExists: string;
  statusNotExists: string;
  statusError: string;
  massTitle: string;
  massSubtitle: string;
  pickTxtFile: string;
  checkFile: string;
  uploading: string;
  sendTitle: string;
  sendSubtitle: string;
  sendEngineNote: string;
  sendNumbersLabel: string;
  sendNumbersPlaceholder: string;
  sendExceeded: (extra: number) => string;
  sendFormatNote: string;
  sendMessageLabel: string;
  sendChars: (n: number) => string;
  sendMessagePlaceholder: string;
  sendDelayNote: string;
  sendDelayLabel: string;
  sendDelayUnit: string;
  sendDelayHint: string;
  sendDelayDynamicNote: (sec: number) => string;
  sendBtn: string;
  sendBtnCount: (n: number) => string;
  sendProgressTitle: string;
  colTargetNumber: string;
  sendSent: string;
  sendFailed: string;
  sendSending: string;
  sendWaiting: string;
  sendWaitingSec: (sec: number) => string;
  sendPending: string;
  navSessions: string;
  sessionSelectLabel: string;
  sessionsTitle: string;
  sessionsSubtitle: string;
  sessionMaxHint: string;
  sessionSlotLabel: (n: number) => string;
  sessionActiveBadge: string;
  sessionConnectedBadge: string;
  sessionWaitingQrBadge: string;
  sessionConnectingBadge: string;
  sessionDisconnectedBadge: string;
  sessionAuthFailedBadge: string;
  sessionSavedBadge: string;
  sessionEmptyBadge: string;
  sessionSwitchBtn: string;
  sessionActiveNowLabel: string;
  sessionConnectBtn: string;
  sessionReconnectBtn: string;
  sessionLogoutBtn: string;
  sessionDeleteBtn: string;
  sessionRenameBtn: string;
  sessionRenamePlaceholder: string;
  sessionSaveNameBtn: string;
  sessionFailoverTitle: string;
  sessionFailoverDismiss: string;
  sessionDeleteTitle: string;
  sessionDeleteDesc: (label: string) => string;
  sessionLogoutTitle: string;
  sessionLogoutDesc: (label: string) => string;
  sessionQrTab: string;
  sessionPairingTab: string;
  sessionNoNumber: string;
  sessionLastConnectedLabel: string;
  sessionSwitchHint: string;
  sessionAutoFailoverNote: string;
  sessionWaitingQrHint: string;
  sessionRefreshQr: string;
  sessionAuthProgressTitle: string;
  sessionAuthStageStarting: string;
  sessionAuthStageLoadingWa: string;
  sessionAuthStageQrReady: string;
  sessionAuthStagePairingReq: string;
  sessionAuthStagePairingReady: string;
  sessionAuthStageAuthenticated: string;
  sessionAuthStageSyncing: string;
  sessionAuthStageReconnecting: string;
  sessionAuthStageError: string;
  toastDefaultTitleSuccess: string;
  toastDefaultTitleInfo: string;
  toastDefaultTitleWarning: string;
  toastDefaultTitleError: string;
  notifLogBtnLabel: string;
  notifLogTitle: string;
  notifLogSubtitle: string;
  notifLogTabAll: string;
  notifLogTabError: string;
  notifLogTabWarning: string;
  notifLogTabInfo: string;
  notifLogMarkRead: string;
  notifLogClearAll: string;
  notifLogEmpty: string;
  inboxLoadingTitle: string;
  inboxLoadingDefault: string;
  inboxChatUnit: string;
  inboxChatHeading: string;
  inboxStartPhoneTitle: string;
  inboxRefreshTitle: string;
  inboxOpenWebTitle: string;
  inboxPhonePlaceholder: string;
  inboxOpenBtn: string;
  inboxSearchPlaceholder: string;
  inboxClearSearch: string;
  inboxFilterAll: string;
  inboxFilterUnread: string;
  inboxFilterGroups: string;
  inboxFilterCalls: string;
  inboxCallsTitle: string;
  inboxNoCalls: string;
  inboxLoadingCalls: string;
  inboxCallMissedVoice: string;
  inboxCallMissedVideo: string;
  inboxCallIncomingVoice: string;
  inboxCallIncomingVideo: string;
  inboxCallOutgoingVoice: string;
  inboxCallOutgoingVideo: string;
  inboxCallVoice: string;
  inboxCallVideo: string;
  inboxCallOpenChat: string;
  inboxAckPending: string;
  inboxAckSent: string;
  inboxAckDelivered: string;
  inboxAckRead: string;
  inboxAckFailed: string;
  inboxNeedQrPrefix: string;
  inboxNeedQrSuffix: string;
  inboxNoChats: string;
  inboxNoMessages: string;
  inboxWelcomeTitle: string;
  inboxWelcomeDesc: string;
  inboxOpenByPhone: string;
  inboxOpenWaWeb: string;
  inboxIframeNote: string;
  inboxBackToList: string;
  inboxGroup: string;
  inboxContact: string;
  inboxReloadMessages: string;
  inboxLoadingOlder: string;
  inboxLoadOlder: string;
  inboxLoadingMessages: string;
  inboxNoHistory: string;
  inboxYou: string;
  inboxChatPhoto: string;
  inboxZoomPhoto: string;
  inboxLoadingPhoto: string;
  inboxReloadPhoto: string;
  inboxLoadPhoto: string;
  inboxSticker: string;
  inboxLoadingSticker: string;
  inboxReloadSticker: string;
  inboxLoadSticker: string;
  inboxDownloadVideo: string;
  inboxDownloadingVideo: string;
  inboxReloadVideo: string;
  inboxLoadVideo: string;
  inboxLoadingAudio: string;
  inboxPlayAudio: string;
  inboxDownloadDoc: string;
  inboxDownloadingDoc: string;
  inboxReply: string;
  inboxReplyThis: string;
  inboxReplyingTo: string;
  inboxMessageWord: string;
  inboxCancelQuote: string;
  inboxAttachTitle: string;
  inboxAttachImage: string;
  inboxAttachVideo: string;
  inboxAttachAudio: string;
  inboxAttachDocument: string;
  inboxRecordVoice: string;
  inboxStopRecord: string;
  inboxCancelRecord: string;
  inboxRecordingLabel: string;
  inboxCaptionPlaceholder: string;
  inboxSendMedia: string;
  inboxCancelMedia: string;
  inboxMediaTooLarge: string;
  inboxMicDenied: string;
  inboxVoiceNoteName: string;
  inboxTypeMessage: string;
  inboxSendMessage: string;
  inboxEmojiTitle: string;
  inboxSearchEmojiPlaceholder: string;
  inboxNoEmojiFound: string;
  inboxCategorySmileys: string;
  inboxCategoryPeople: string;
  inboxCategoryAnimals: string;
  inboxCategoryFood: string;
  inboxCategoryActivities: string;
  inboxCategoryTravel: string;
  inboxCategoryObjects: string;
  inboxCategorySymbols: string;
  inboxToday: string;
  inboxYesterday: string;
  menuLabel: string;
  inboxDropTitle: string;
  inboxDropSubtitle: string;
  inboxSendAsDocToggle: string;
  inboxFileUnsupported: string;
  inboxPreviewTitle: string;
  inboxOnlineNow: string;
  inboxTypingNow: string;
  inboxRecordingVoiceNow: string;
  inboxLastSeenToday: (time: string) => string;
  inboxLastSeenYesterday: (time: string) => string;
  inboxLastSeenDate: (dateTime: string) => string;
  inboxOfflineHidden: string;
  inboxCheckingStatus: string;
  inboxVideoPreviewHint: string;
  inboxParticipantsCount: (n: number) => string;
  inboxMsgInfoTitle: string;
  inboxSentAtLabel: string;
  inboxDeliveredAtLabel: string;
  inboxReadAtLabel: string;
  inboxWaitingReceipt: string;
  inboxLoadingMsgInfo: string;
  inboxViewMsgInfo: string;
  inboxReadByRecipients: string;
  inboxDeliveredToRecipients: string;
  inboxRemainingCount: (n: number) => string;
  fixesRunTitle: string;
  fixesRunIntro: string;
  fixesStandaloneIntro: string;
  fixesFilesTitle: string;
  fixesFilesSubtitle: string;
  fixesCopyCode: string;
  fixesDownload: string;
  fixesLoadingCode: string;
  fixesListTitle: (n: number) => string;
  fixesListSubtitle: string;
  fixesAll: string;
  fixesProblem: string;
  fixesFix: string;
  close: string;
  serverModalTitle: string;
  serverModalDesc: string;
  serverInputLabel: string;
  useDefault: string;
  saveConnect: string;
  installIosTitle: string;
  installDesktopTitle: string;
  installIosStep1: string;
  installIosStep2: string;
  installDesktopIntro: string;
  installDesktopStep1: string;
  installDesktopStep2: string;
  installDesktopStep3: string;
  urlCopied: string;
  copyAppUrl: string;
  gotIt: string;
  photoPreviewSub: string;
  photoCloseTitle: string;
  photoPrev: string;
  photoNext: string;
  photoLoadError: string;
  openChat: string;
  originalImage: string;
  back: string;
  next: string;
  offlineNotice: string;
  themeLight: string;
  themeDark: string;
  themeToggleToLight: string;
  themeToggleToDark: string;
  profileDisplayName: string;
  profilePushname: string;
  profileSavedName: string;
  profileVerifiedName: string;
  profileAbout: string;
  profileAboutEmpty: string;
  profileAboutUpdated: string;
  profileAccountType: string;
  profilePersonal: string;
  profileBusiness: string;
  profileEnterprise: string;
  profileInContacts: string;
  profileCommonGroups: string;
  profileBizCategory: string;
  profileBizDesc: string;
  profileBizEmail: string;
  profileBizWebsite: string;
  profileBizAddress: string;
  profileBizLabels: string;
  profileBizHours: string;
  profileBizOpenNow: string;
  profileBizClosedNow: string;
  profileBizOpen24h: string;
  profileBizAppointment: string;
  profileBizClosedDay: string;
  profileBizHoursEmpty: string;
  profileNameHidden: string;
  inboxAlbumMoreUnopened: (n: number) => string;
  inboxAlbumPhotosCount: (n: number) => string;
  profileJid: string;
  profileBlocked: string;
  yesWord: string;
  noWord: string;
  uiBtnLabel: string;
  uiPanelTitle: string;
  uiPanelSubtitle: string;
  uiThemeModeLabel: string;
  uiColorBox: string;
  uiColorButton: string;
  uiColorBg: string;
  uiColorText: string;
  uiColorReset: string;
  uiColorDefault: string;
  uiPresetLabel: string;
  npmUpdateTitle: string;
  npmUpdateSubtitle: string;
  npmUpdateBtn: string;
  npmUpdatingBtn: string;
  npmUpdateSuccess: string;
  npmUpdateFailed: string;
  setupStartBtn: string;
  setupStartingBtn: string;
  installLegacyBtn: string;
  installLegacyRunningBtn: string;
  npmBuildBtn: string;
  npmBuildingBtn: string;
  npmBuildSuccess: string;
  npmBuildFailed: string;
  inboxRepairingTitle: string;
  inboxRepairingSubtitle: string;
  inboxRetryNowBtn: string;
  inboxE2eeFooter: string;
  gitUpdateBtn: string;
  gitUpdatingBtn: string;
  gitUpdateSuccess: string;
  gitUpdateFailed: string;
  inboxFabTabContacts: string;
  inboxFabTabAddContact: string;
  inboxFabTabNewGroup: string;
  inboxContactsSearchPlaceholder: string;
  inboxContactsEmpty: string;
  inboxContactsLoading: string;
  inboxAddContactNamePlaceholder: string;
  inboxAddContactPhonePlaceholder: string;
  inboxSaveContactBtn: string;
  inboxSaveAndChatBtn: string;
  inboxGroupNamePlaceholder: string;
  inboxGroupAddPhonePlaceholder: string;
  inboxCreateGroupBtn: string;
  inboxGroupSelectedLabel: string;
  inboxFilterStories: string;
  inboxStoriesTitle: string;
  inboxStoriesEmpty: string;
  inboxStoriesLoading: string;
  inboxStoryRecent: string;
  inboxStoryViewed: string;
  pkgStatusInstalled: string;
  pkgStatusMissing: string;
  sessionEverConnectedQrHint: string;
  inboxNewChatFabTitle: string;
  inboxNewChatPopoverTitle: string;
  sessionProxyTitle: string;
  sessionProxyDirect: string;
  sessionProxyHostPlaceholder: string;
  sessionProxyPortPlaceholder: string;
  sessionProxyUserPlaceholder: string;
  sessionProxyPassPlaceholder: string;
  sessionProxySaveConnect: string;
  sessionProxySaveOnly: string;
  sessionProxyActiveBadge: string;
  sessionDirectBadge: string;
  sessionCheckIpBtn: string;
  sessionCheckingIp: string;
  sessionIpUnknown: string;
  sessionBandwidthLabel: string;
  inboxLinkPreviewLoading: string;
  inboxOpenLink: string;
  sysMonTitle: string;
  sysMonSubtitle: string;
  sysMonLive: string;
  sysMonCpu: string;
  sysMonMemory: string;
  sysMonGpu: string;
  sysMonLocalNet: string;
  sysMonSessionBw: string;
  sysMonGpuUnsupported: string;
  sysMonDownloadRate: string;
  sysMonUploadRate: string;
  sysMonTotalTraffic: string;
}

export const TRANSLATIONS: Record<Lang, TranslationDict> = {
  id: {
    brand: 'WANTAP',
    navAria: 'Halaman utama',
    navTools: 'Semua Alat',
    navSend: 'Kirim Pesan',
    navInbox: 'Pesan Masuk',
    navSessions: 'Multi Sesi',
    navFixes: 'Kode Perbaikan',
    online: 'Online',
    installPc: 'Install PC',
    serverUrl: 'URL Server',
    qrAlt: 'QR Code WhatsApp',
    qrConnected: 'Terhubung',
    qrNeedLocal: 'Butuh Engine Lokal',
    qrWaiting: 'Menunggu QR',
    waStatusLabel: 'Status WhatsApp:',
    useLocalhost: 'Pakai localhost:3000',
    openFixes: 'Buka Kode Perbaikan',
    connectLocal: 'Hubungkan Server Lokal',
    refreshQr: 'Segarkan QR',
    linkMethodQr: 'Scan QR Code',
    linkMethodPhone: 'Tautkan dengan Nomor HP',
    pairingPhoneLabel: 'Nomor HP WhatsApp (dengan kode negara)',
    pairingPhonePlaceholder: 'Contoh: +6281234567890 atau 081234567890',
    pairingGetCode: 'Dapatkan Kode WhatsApp',
    pairingGettingCode: 'Meminta kode...',
    pairingRefreshCode: 'Segarkan Kode Nomor HP',
    pairingRefreshingCode: 'Menyegarkan...',
    pairingOver5MinHint: 'Sudah >5 menit — klik Segarkan Kode Nomor HP atau tunggu watchdog memperbaiki otomatis.',
    pairingTimerLabel: (sec) => {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `Aktif ${m}:${String(s).padStart(2, '0')}`;
    },
    pairingCodeLabel: 'Kode Tautan Manual WhatsApp (masukkan di HP Anda)',
    pairingStepsHint: 'Buka WhatsApp di HP > Perangkat Tertaut > Tautkan Perangkat > Tautkan dengan nomor telepon saja > ketik kode 8 karakter di atas secara manual.',
    pairingInvalidPhone: 'Masukkan nomor WhatsApp yang valid (contoh: +6281234567890).',
    pairingNeedLocalHint: 'Jalankan server lokal (npm start) agar kode manual WhatsApp dapat dibuat langsung dari akun Anda.',
    logout: 'Logout',
    logoutTitle: 'Logout Sesi WhatsApp',
    logoutDesc: 'Sesi aktif akan ditutup dan Anda perlu memindai ulang QR Code.',
    destroySession: 'Hancurkan Sesi',
    destroyTitle: 'Hancurkan Sesi & Cache',
    destroyDesc: 'Semua data sesi tersimpan akan dihapus dan pairing QR baru akan dimulai.',
    clearCache: 'Bersihkan Cache',
    clearCacheTitle: 'Bersihkan Cache Web',
    clearCacheDesc: 'Hapus folder .wwebjs_cache tanpa memutus sesi WhatsApp Anda.',
    clearCacheBtn: 'Bersihkan',
    profileTitle: 'Pencarian Info Profil WhatsApp',
    profileSubtitle: 'Masukkan nomor lengkap dengan kode negara (contoh: +6281234567890).',
    search: 'Cari',
    noPhoto: 'NO FOTO',
    registered: 'Terdaftar di WhatsApp',
    notRegistered: 'Tidak Terdaftar',
    openWaMe: 'Buka wa.me',
    viewPhoto: 'Lihat foto',
    localGenTitle: 'Generator Nomor Lokal (ID)',
    localGenSubtitle: 'Awalan 4–6 karakter (+ hanya di depan), kode HLR 2 digit, rentang BigInt.',
    prefixLabel: 'Awalan (4–6 Karakter)',
    hlrLabel: 'Kode Operator/HLR (2 Digit)',
    startFrom: 'Mulai Dari',
    endAt: 'Sampai Dengan',
    prefixPreview: 'Awalan',
    hlrEstimate: 'Estimasi HLR',
    simulation: 'Simulasi',
    generate: 'Generate',
    copy: 'Salin',
    copied: 'Tersalin',
    clear: 'Hapus',
    output: 'Output',
    sendToChecker: 'Kirim ke Pemeriksa',
    localOutputPlaceholder: 'Nomor lokal akan muncul di sini...',
    noNumbersToDownload: 'Belum ada nomor untuk diunduh.',
    hlrMapTitle: 'Peta HLR Provinsi (Simulasi)',
    searchProvince: 'Cari provinsi...',
    intGenTitle: 'Generator Nomor Internasional',
    intGenSubtitle: 'Masukkan kode negara tanpa tanda + atau klik negara dari daftar.',
    countryCode: 'Kode Negara',
    country: 'Negara',
    other: 'Lainnya',
    intOutputPlaceholder: 'Nomor internasional akan muncul di sini...',
    countryMapTitle: 'Peta Kode Negara (Simulasi)',
    searchCountry: 'Cari negara/kode...',
    instantTitle: 'Pemeriksa Nomor Instan',
    instantSubtitle: 'Masukkan daftar nomor (satu per baris) untuk pemeriksaan WhatsApp real-time atau format & validasi tautan wa.me.',
    checkOnWa: 'Periksa di WhatsApp',
    formatValidate: 'Format & Validasi Cepat',
    pause: 'Jeda',
    resume: 'Lanjut',
    continueBtn: 'Lanjutkan',
    stop: 'Berhenti',
    cancel: 'Batalkan',
    formatResultTitle: 'Hasil Format & Tautan wa.me',
    colNo: 'No.',
    colOriginal: 'Asli',
    colValidation: 'Validasi',
    colLink: 'Tautan',
    colPhone: 'Nomor Telepon',
    colStatus: 'Status',
    colDetail: 'Keterangan',
    colPhoto: 'Foto',
    valid: 'Valid',
    invalid: 'Tidak Valid',
    found: 'Ditemukan',
    foundWithPhoto: 'Ditemukan (Dengan Foto)',
    foundWithoutPhoto: 'Ditemukan (Tanpa Foto)',
    notFound: 'Tidak Ditemukan',
    download: 'Unduh',
    registeredPlaceholder: 'Nomor terdaftar...',
    registeredWithPhotoPlaceholder: 'Nomor aktif dengan foto profil...',
    registeredWithoutPhotoPlaceholder: 'Nomor aktif tanpa foto profil...',
    notRegisteredPlaceholder: 'Nomor tidak terdaftar...',
    statusExists: 'Ada',
    statusNotExists: 'Tidak Ada',
    statusError: 'Error / Gagal Cek',
    massTitle: 'Pemeriksa File Massal (.txt)',
    massSubtitle: 'Unggah file .txt berisi satu nomor per baris untuk pemindaian massal otomatis.',
    pickTxtFile: 'Pilih file daftar nomor (.txt)...',
    checkFile: 'Periksa File',
    uploading: 'Mengunggah',
    sendTitle: 'Kirim Pesan Berurutan (Maks. 10 Nomor)',
    sendSubtitle: 'Masukkan hingga 10 nomor tujuan (satu nomor per baris) dan isi pesan. Saat tombol Kirim ditekan, pesan dikirim berurutan dari nomor ke-1 hingga nomor terakhir.',
    sendEngineNote: 'Pengiriman pesan asli membutuhkan server.js lokal dengan whatsapp-web.js & Chromium. Unduh file perbaikan di tab Kode Perbaikan atau arahkan URL Server ke server lokal Anda.',
    sendNumbersLabel: 'Daftar Nomor Tujuan (1 nomor per baris)',
    sendNumbersPlaceholder: '+6281234567890\n081234567891\n081234567892\n...maksimal 10 baris',
    sendExceeded: (extra) => `Melebihi batas maksimal 10 nomor. Hapus ${extra} baris terlebih dahulu.`,
    sendFormatNote: 'Format lokal (08...) atau internasional (+62...) otomatis diubah ke E.164 saat dikirim.',
    sendMessageLabel: 'Isi Pesan',
    sendChars: (n) => `${n} karakter`,
    sendMessagePlaceholder: 'Tulis pesan yang ingin dikirim ke semua nomor di sebelah kiri...',
    sendDelayNote: 'Atur jeda waktu manual (detik) sebelum pesan dikirim ke nomor berikutnya.',
    sendDelayLabel: 'Jeda Waktu per Nomor (Detik)',
    sendDelayUnit: 'detik',
    sendDelayHint: 'Rentang 0 – 300 detik. Contoh: 5 detik berarti menunggu 5 detik sebelum lanjut ke nomor berikutnya.',
    sendDelayDynamicNote: (sec) =>
      sec <= 0
        ? 'Tanpa jeda — pesan dikirim berurutan secepat mungkin.'
        : `Pesan dikirim satu per satu dengan jeda ${sec} detik antar nomor.`,
    sendBtn: 'Kirim',
    sendBtnCount: (n) => `Kirim (${n} Nomor)`,
    sendProgressTitle: 'Progres Pengiriman Berurutan',
    colTargetNumber: 'Nomor Tujuan',
    sendSent: 'Terkirim',
    sendFailed: 'Gagal',
    sendSending: 'Mengirim...',
    sendWaiting: 'Menunggu jeda',
    sendWaitingSec: (sec) => `Jeda ${sec}d`,
    sendPending: 'Menunggu',
    sessionSelectLabel: 'Pilih Sesi WhatsApp',
    sessionsTitle: 'Multi Sesi WhatsApp (Maks. 6 Sesi)',
    sessionsSubtitle: 'Kelola hingga 6 akun WhatsApp berbeda menggunakan scan QR Code atau tautan nomor HP. Jika sesi aktif terputus mendadak, aplikasi otomatis berpindah ke sesi lain yang pernah terhubung.',
    sessionMaxHint: 'Maks. 6 sesi aktif/tersimpan terpisah',
    sessionSlotLabel: (n) => `Sesi ${n}`,
    sessionActiveBadge: 'Aktif Dipakai',
    sessionConnectedBadge: 'Terhubung',
    sessionWaitingQrBadge: 'Menunggu QR',
    sessionConnectingBadge: 'Menghubungkan',
    sessionDisconnectedBadge: 'Terputus',
    sessionAuthFailedBadge: 'Auth Gagal',
    sessionSavedBadge: 'Tersimpan',
    sessionEmptyBadge: 'Kosong',
    sessionSwitchBtn: 'Gunakan Sesi Ini',
    sessionActiveNowLabel: 'Sedang Dipakai',
    sessionConnectBtn: 'Mulai / Tautkan',
    sessionReconnectBtn: 'Hubungkan Ulang',
    sessionLogoutBtn: 'Logout',
    sessionDeleteBtn: 'Reset / Hapus',
    sessionRenameBtn: 'Ubah Nama',
    sessionRenamePlaceholder: 'Nama label sesi...',
    sessionSaveNameBtn: 'Simpan',
    sessionFailoverTitle: 'Pengalihan Sesi Otomatis',
    sessionFailoverDismiss: 'Tutup pemberitahuan',
    sessionDeleteTitle: 'Reset & Hapus Sesi',
    sessionDeleteDesc: (label) => `Seluruh data login tersimpan untuk "${label}" akan dihapus dari server lokal.`,
    sessionLogoutTitle: 'Logout Sesi WhatsApp',
    sessionLogoutDesc: (label) => `Sesi "${label}" akan diputus secara manual tanpa memicu pengalihan otomatis.`,
    sessionQrTab: 'Kode QR',
    sessionPairingTab: 'Nomor HP',
    sessionNoNumber: 'Belum ada nomor tertaut',
    sessionLastConnectedLabel: 'Terakhir terhubung',
    sessionSwitchHint: 'Pilih sesi untuk langsung berpindah akun di Semua Alat, Kirim Pesan, dan Pesan Masuk.',
    sessionAutoFailoverNote: 'Auto-failover aktif: saat akun aktif putus mendadak, sistem otomatis pindah ke akun lain yang siap atau pernah terhubung.',
    sessionWaitingQrHint: 'Klik "Mulai / Tautkan" untuk memunculkan QR Code atau gunakan tautan nomor HP.',
    sessionRefreshQr: 'Segarkan QR',
    sessionAuthProgressTitle: 'Proses Menautkan',
    sessionAuthStageStarting: 'Membuka browser Chromium...',
    sessionAuthStageLoadingWa: 'Memuat WhatsApp Web...',
    sessionAuthStageQrReady: 'Kode QR siap dipindai',
    sessionAuthStagePairingReq: 'Meminta kode tautan nomor HP...',
    sessionAuthStagePairingReady: 'Kode tautan 8 karakter siap',
    sessionAuthStageAuthenticated: 'Terautentikasi di HP — menyiapkan sesi...',
    sessionAuthStageSyncing: 'Menyinkronkan WhatsApp Web...',
    sessionAuthStageReconnecting: 'Menyambungkan ulang otomatis...',
    sessionAuthStageError: 'Gagal menautkan',
    toastDefaultTitleSuccess: 'Berhasil',
    toastDefaultTitleInfo: 'Pemberitahuan',
    toastDefaultTitleWarning: 'Perbaikan Otomatis',
    toastDefaultTitleError: 'Terjadi Kesalahan',
    notifLogBtnLabel: 'Notifikasi',
    notifLogTitle: 'Log Notifikasi & Error',
    notifLogSubtitle: 'Riwayat semua pemberitahuan sistem, perbaikan otomatis, dan error.',
    notifLogTabAll: 'Semua',
    notifLogTabError: 'Error',
    notifLogTabWarning: 'Peringatan',
    notifLogTabInfo: 'Info',
    notifLogMarkRead: 'Tandai Dibaca',
    notifLogClearAll: 'Hapus Semua',
    notifLogEmpty: 'Belum ada notifikasi atau error tercatat.',
    inboxLoadingTitle: 'WhatsApp Web',
    inboxLoadingDefault: 'Menghubungkan dan memuat data percakapan...',
    inboxChatUnit: 'chat',
    inboxChatHeading: 'Chat',
    inboxStartPhoneTitle: 'Mulai chat via nomor HP',
    inboxRefreshTitle: 'Segarkan daftar chat',
    inboxOpenWebTitle: 'Buka web.whatsapp.com di tab baru (WhatsApp memblokir iframe)',
    inboxPhonePlaceholder: 'Nomor HP: +62812...',
    inboxOpenBtn: 'Buka',
    inboxSearchPlaceholder: 'Cari atau mulai chat baru',
    inboxClearSearch: 'Hapus pencarian',
    inboxFilterAll: 'Semua',
    inboxFilterUnread: 'Belum dibaca',
    inboxFilterGroups: 'Grup',
    inboxFilterCalls: 'Panggilan',
    inboxCallsTitle: 'Riwayat Panggilan',
    inboxNoCalls: 'Belum ada log panggilan yang tercatat.',
    inboxLoadingCalls: 'Memuat log panggilan...',
    inboxCallMissedVoice: 'Panggilan suara tak terjawab',
    inboxCallMissedVideo: 'Panggilan video tak terjawab',
    inboxCallIncomingVoice: 'Panggilan suara masuk',
    inboxCallIncomingVideo: 'Panggilan video masuk',
    inboxCallOutgoingVoice: 'Panggilan suara keluar',
    inboxCallOutgoingVideo: 'Panggilan video keluar',
    inboxCallVoice: 'Panggilan suara',
    inboxCallVideo: 'Panggilan video',
    inboxCallOpenChat: 'Buka chat',
    inboxAckPending: 'Menunggu dikirim',
    inboxAckSent: 'Terkirim ke server',
    inboxAckDelivered: 'Tersampaikan',
    inboxAckRead: 'Dibaca / diputar',
    inboxAckFailed: 'Gagal mengirim',
    inboxNeedQrPrefix: 'Pindai QR Code WhatsApp terlebih dahulu di tab',
    inboxNeedQrSuffix: 'untuk membuka chat Anda.',
    inboxNoChats: 'Tidak ada percakapan ditemukan.',
    inboxNoMessages: 'Belum ada pesan',
    inboxWelcomeTitle: 'WhatsApp Web Langsung',
    inboxWelcomeDesc: 'Pilih percakapan di daftar kiri atau klik ikon tambah kontak untuk membuka nomor HP tertentu. Riwayat chat, panggilan, foto, video, stiker, suara, dokumen, dan balasan terhubung langsung ke akun WhatsApp Anda.',
    inboxOpenByPhone: 'Buka Chat via Nomor HP',
    inboxOpenWaWeb: 'Buka web.whatsapp.com',
    inboxIframeNote: 'Halaman resmi web.whatsapp.com memblokir iframe (X-Frame-Options: DENY), sehingga antarmuka ini menampilkan sesi WhatsApp Anda secara langsung.',
    inboxBackToList: 'Kembali ke daftar chat',
    inboxGroup: 'Grup WhatsApp',
    inboxContact: 'Kontak WhatsApp',
    inboxReloadMessages: 'Muat ulang pesan',
    inboxLoadingOlder: 'Memuat riwayat...',
    inboxLoadOlder: 'Muat riwayat lebih lama',
    inboxLoadingMessages: 'Memuat riwayat pesan...',
    inboxNoHistory: 'Belum ada riwayat pesan di percakapan ini.',
    inboxYou: 'Anda',
    inboxChatPhoto: 'Foto Chat',
    inboxZoomPhoto: 'Klik untuk memperbesar foto',
    inboxLoadingPhoto: 'Memuat foto...',
    inboxReloadPhoto: 'Muat ulang foto',
    inboxLoadPhoto: 'Muat Foto',
    inboxSticker: 'Stiker',
    inboxLoadingSticker: 'Memuat stiker...',
    inboxReloadSticker: 'Muat ulang stiker',
    inboxLoadSticker: 'Muat Stiker',
    inboxDownloadVideo: 'Unduh Video',
    inboxDownloadingVideo: 'Mengunduh video...',
    inboxReloadVideo: 'Muat ulang Video',
    inboxLoadVideo: 'Putar / Muat Video',
    inboxLoadingAudio: 'Memuat audio...',
    inboxPlayAudio: 'Putar Pesan Suara',
    inboxDownloadDoc: 'Unduh Dokumen',
    inboxDownloadingDoc: 'Mengunduh...',
    inboxReply: 'Balas',
    inboxReplyThis: 'Balas pesan ini',
    inboxReplyingTo: 'Membalas:',
    inboxMessageWord: 'Pesan',
    inboxCancelQuote: 'Batalkan kutipan',
    inboxAttachTitle: 'Lampirkan gambar, video, suara, atau dokumen',
    inboxAttachImage: 'Gambar / Foto',
    inboxAttachVideo: 'Video',
    inboxAttachAudio: 'File Suara / Audio',
    inboxAttachDocument: 'Dokumen',
    inboxRecordVoice: 'Rekam pesan suara',
    inboxStopRecord: 'Selesai & lampirkan suara',
    inboxCancelRecord: 'Batalkan rekaman',
    inboxRecordingLabel: 'Merekam suara...',
    inboxCaptionPlaceholder: 'Tambah keterangan (opsional)...',
    inboxSendMedia: 'Kirim lampiran',
    inboxCancelMedia: 'Batalkan lampiran',
    inboxMediaTooLarge: 'Ukuran file maksimal 20 MB.',
    inboxMicDenied: 'Izin mikrofon ditolak atau tidak tersedia di browser ini.',
    inboxVoiceNoteName: 'Pesan Suara',
    inboxTypeMessage: 'Ketik pesan',
    inboxSendMessage: 'Kirim pesan',
    inboxEmojiTitle: 'Pilih Emoji',
    inboxSearchEmojiPlaceholder: 'Cari emoji...',
    inboxNoEmojiFound: 'Emoji tidak ditemukan',
    inboxCategorySmileys: 'Senyum & Emosi',
    inboxCategoryPeople: 'Orang & Tubuh',
    inboxCategoryAnimals: 'Hewan & Alam',
    inboxCategoryFood: 'Makanan & Minuman',
    inboxCategoryActivities: 'Aktivitas & Olahraga',
    inboxCategoryTravel: 'Perjalanan & Tempat',
    inboxCategoryObjects: 'Objek & Barang',
    inboxCategorySymbols: 'Simbol & Bendera',
    inboxToday: 'Hari Ini',
    inboxYesterday: 'Kemarin',
    menuLabel: 'Menu',
    inboxDropTitle: 'Lepaskan file di sini untuk pratinjau & kirim',
    inboxDropSubtitle: 'Mendukung foto, video, pesan suara/audio, atau dokumen (maks. 20 MB)',
    inboxSendAsDocToggle: 'Kirim sebagai dokumen',
    inboxFileUnsupported: 'Format file tidak didukung atau berisiko (SVG/HTML ditolak).',
    inboxPreviewTitle: 'Pratinjau Lampiran',
    inboxOnlineNow: 'online',
    inboxTypingNow: 'sedang mengetik...',
    inboxRecordingVoiceNow: 'sedang merekam suara...',
    inboxLastSeenToday: (time) => `terakhir aktif hari ini pukul ${time}`,
    inboxLastSeenYesterday: (time) => `terakhir aktif kemarin pukul ${time}`,
    inboxLastSeenDate: (dateTime) => `terakhir aktif ${dateTime}`,
    inboxOfflineHidden: 'Offline · terakhir aktif disembunyikan',
    inboxCheckingStatus: 'Memeriksa status aktif...',
    inboxVideoPreviewHint: 'Pratinjau video',
    inboxParticipantsCount: (n) => `${n} peserta`,
    inboxMsgInfoTitle: 'Info Pesan',
    inboxSentAtLabel: 'Terkirim ke server',
    inboxDeliveredAtLabel: 'Tersampaikan',
    inboxReadAtLabel: 'Dilihat / Dibaca',
    inboxWaitingReceipt: 'Menunggu konfirmasi penerima',
    inboxLoadingMsgInfo: 'Memuat info waktu pengiriman...',
    inboxViewMsgInfo: 'Lihat info waktu terkirim & dibaca',
    inboxReadByRecipients: 'Dibaca oleh',
    inboxDeliveredToRecipients: 'Tersampaikan ke',
    inboxRemainingCount: (n) => `dan ${n} peserta lain menunggu`,
    fixesRunTitle: 'Cara Menjalankan Otomatis (Windows / Linux / macOS)',
    fixesRunIntro: 'Di proyek utama, cukup jalankan perintah berikut. Skrip otomatis mendeteksi OS dan browser bawaan (Chrome, Edge, Brave, atau Chromium), memasang modul WhatsApp jika belum ada, dan mengompilasi ulang seluruh kode:',
    fixesStandaloneIntro: 'Jika Anda memakai 3 file terpisah di bawah ini (folder fixed-standalone), masuk dulu ke folder tersebut lalu jalankan npm install && npm start. Setelah berjalan, buka http://localhost:3000 langsung di browser komputer Anda, atau klik URL Server lalu pilih Pakai localhost:3000.',
    fixesFilesTitle: 'File Kode Siap Pakai',
    fixesFilesSubtitle: 'Tinjau, salin, atau unduh file perbaikan langsung.',
    fixesCopyCode: 'Salin Kode',
    fixesDownload: 'Unduh',
    fixesLoadingCode: 'Memuat isi file...',
    fixesListTitle: (n) => `Daftar Bug yang Diperbaiki (${n})`,
    fixesListSubtitle: 'Perubahan pada server.js, index.html, dan package.json.',
    fixesAll: 'Semua',
    fixesProblem: 'Masalah:',
    fixesFix: 'Perbaikan:',
    close: 'Tutup',
    serverModalTitle: 'Konfigurasi URL Server Backend',
    serverModalDesc: 'Arahkan ke server lokal yang menjalankan server.js (contoh: http://localhost:3000).',
    serverInputLabel: 'Alamat Server Socket.IO',
    useDefault: 'Gunakan default',
    saveConnect: 'Simpan & Sambungkan',
    installIosTitle: 'Pasang di iPhone / iPad',
    installDesktopTitle: 'Pasang sebagai Aplikasi Desktop PC',
    installIosStep1: 'Ketuk tombol Bagikan di Safari.',
    installIosStep2: 'Gulir ke bawah lalu pilih Tambahkan ke Layar Utama.',
    installDesktopIntro: 'Browser ini sedang memblokir popup install otomatis (biasanya terjadi jika dibuka di dalam pratinjau). Untuk memasang langsung ke Desktop PC:',
    installDesktopStep1: 'Salin URL aplikasi lalu buka di tab baru Google Chrome atau Microsoft Edge.',
    installDesktopStep2: 'Klik tombol Install PC di kanan atas, atau klik ikon install di sisi kanan bilah alamat browser.',
    installDesktopStep3: 'Klik Install — aplikasi akan muncul di Desktop / Start Menu dan berjalan di jendela terpisah.',
    urlCopied: 'URL Tersalin',
    copyAppUrl: 'Salin URL Aplikasi',
    gotIt: 'Mengerti',
    photoPreviewSub: 'Pratinjau Foto WhatsApp',
    photoCloseTitle: 'Tutup (Esc)',
    photoPrev: 'Foto sebelumnya',
    photoNext: 'Foto berikutnya',
    photoLoadError: 'Gambar tidak dapat ditampilkan.',
    openChat: 'Buka Chat',
    originalImage: 'Gambar Asli',
    back: 'Back',
    next: 'Next',
    offlineNotice: 'Mode Offline — Antarmuka tersimpan tetap dapat dibuka.',
    themeLight: 'Terang',
    themeDark: 'Gelap',
    themeToggleToLight: 'Aktifkan mode terang',
    themeToggleToDark: 'Kembali ke tema gelap asli',
    profileDisplayName: 'Nama Tampilan',
    profilePushname: 'Nama Profil WA (Pushname)',
    profileSavedName: 'Nama Tersimpan di Kontak',
    profileVerifiedName: 'Nama Bisnis Terverifikasi',
    profileAbout: 'Info / Bio Status WhatsApp',
    profileAboutEmpty: 'Info/bio disembunyikan oleh privasi akun atau kosong',
    profileAboutUpdated: 'Diperbarui',
    profileAccountType: 'Tipe Akun',
    profilePersonal: 'Akun Pribadi',
    profileBusiness: 'WhatsApp Business',
    profileEnterprise: 'WhatsApp Enterprise',
    profileInContacts: 'Tersimpan di Kontak HP',
    profileCommonGroups: 'Grup Bersama',
    profileBizCategory: 'Kategori Bisnis',
    profileBizDesc: 'Deskripsi Bisnis',
    profileBizEmail: 'Email Bisnis',
    profileBizWebsite: 'Situs Web',
    profileBizAddress: 'Alamat Kantor / Bisnis',
    profileBizLabels: 'Label Bisnis',
    profileBizHours: 'Jam Buka Kantor / Bisnis',
    profileBizOpenNow: 'Buka Sekarang',
    profileBizClosedNow: 'Tutup Sekarang',
    profileBizOpen24h: 'Buka 24 Jam',
    profileBizAppointment: 'Dengan Janji Temu',
    profileBizClosedDay: 'Tutup',
    profileBizHoursEmpty: 'Jam operasional tidak dicantumkan oleh bisnis ini',
    profileNameHidden: 'Nama profil belum tersedia / dibatasi privasi WhatsApp',
    inboxAlbumMoreUnopened: (n: number) => `${n} gambar lagi belum dibuka`,
    inboxAlbumPhotosCount: (n: number) => `${n} foto`,
    profileJid: 'WhatsApp JID',
    profileBlocked: 'Diblokir',
    yesWord: 'Ya',
    noWord: 'Tidak',
    uiBtnLabel: 'UI',
    uiPanelTitle: 'Pengaturan Warna UI',
    uiPanelSubtitle: 'Ubah mode terang/gelap dan pilih warna sesuka hati dari spektrum lengkap.',
    uiThemeModeLabel: 'Mode Dasar',
    uiColorBox: 'Warna Kotak',
    uiColorButton: 'Warna Button',
    uiColorBg: 'Warna Background',
    uiColorText: 'Warna Font / Tulisan',
    uiColorReset: 'Reset Default',
    uiColorDefault: 'Default',
    uiPresetLabel: 'Spektrum Cepat',
    npmUpdateTitle: 'Update Paket NPM di Server',
    npmUpdateSubtitle: 'Menjalankan perintah npm update langsung di server untuk memperbarui dependensi aplikasi.',
    npmUpdateBtn: 'Update NPM',
    npmUpdatingBtn: 'Sedang mengupdate packet...',
    npmUpdateSuccess: 'Paket NPM server berhasil diperbarui.',
    npmUpdateFailed: 'Gagal memperbarui paket NPM server.',
    setupStartBtn: 'npm run setup && npm start',
    setupStartingBtn: 'Menjalankan setup & restart...',
    installLegacyBtn: 'npm install --no-save --legacy-peer-deps',
    installLegacyRunningBtn: 'Memasang modul legacy-peer-deps...',
    npmBuildBtn: 'npm run build',
    npmBuildingBtn: 'Sedang build proyek...',
    npmBuildSuccess: 'npm run build berhasil diselesaikan.',
    npmBuildFailed: 'npm run build gagal dijalankan.',
    inboxRepairingTitle: 'Memperbaiki koneksi WhatsApp Web',
    inboxRepairingSubtitle: 'Sistem sedang memulihkan & memuat ulang daftar chat secara otomatis...',
    inboxRetryNowBtn: 'Coba Ulang Sekarang',
    inboxE2eeFooter: 'Terenkripsi end-to-end melalui sesi WhatsApp Anda',
    gitUpdateBtn: 'Update Versi',
    gitUpdatingBtn: 'Memperbarui dari GitHub...',
    gitUpdateSuccess: 'Versi terbaru dari GitHub berhasil diterapkan.',
    gitUpdateFailed: 'Gagal memperbarui versi dari GitHub.',
    inboxFabTabContacts: 'Kontak',
    inboxFabTabAddContact: 'Tambah',
    inboxFabTabNewGroup: 'Grup Baru',
    inboxContactsSearchPlaceholder: 'Cari nama atau nomor kontak...',
    inboxContactsEmpty: 'Belum ada kontak ditemukan.',
    inboxContactsLoading: 'Memuat daftar kontak...',
    inboxAddContactNamePlaceholder: 'Nama kontak (mis. Budi)',
    inboxAddContactPhonePlaceholder: 'Nomor HP (+62812...)',
    inboxSaveContactBtn: 'Simpan Kontak',
    inboxSaveAndChatBtn: 'Simpan & Chat',
    inboxGroupNamePlaceholder: 'Nama grup baru...',
    inboxGroupAddPhonePlaceholder: 'Tambah nomor manual (+628...)',
    inboxCreateGroupBtn: 'Buat Grup',
    inboxGroupSelectedLabel: 'Peserta dipilih',
    inboxFilterStories: 'Story',
    inboxStoriesTitle: 'Status / Story Kontak',
    inboxStoriesEmpty: 'Belum ada status/story aktif saat ini.',
    inboxStoriesLoading: 'Memuat status/story...',
    inboxStoryRecent: 'Pembaruan Terbaru',
    inboxStoryViewed: 'Sudah Dilihat',
    pkgStatusInstalled: 'Modul WhatsApp terpasang',
    pkgStatusMissing: 'Modul belum terpasang di server',
    sessionEverConnectedQrHint: 'Sesi ini sebelumnya sudah tertaut — coba klik Segarkan QR untuk menyambung ulang, atau pindai QR bila WhatsApp meminta tautan ulang.',
    inboxNewChatFabTitle: 'Mulai Chat Baru',
    inboxNewChatPopoverTitle: 'Mulai Chat Baru',
    sessionProxyTitle: 'Setelan Proxy Sesi',
    sessionProxyDirect: 'Direct (Tanpa Proxy)',
    sessionProxyHostPlaceholder: 'Host / IP Proxy (mis. 127.0.0.1)',
    sessionProxyPortPlaceholder: 'Port',
    sessionProxyUserPlaceholder: 'Username (opsional)',
    sessionProxyPassPlaceholder: 'Password (opsional)',
    sessionProxySaveConnect: 'Simpan & Hubungkan',
    sessionProxySaveOnly: 'Simpan Proxy',
    sessionProxyActiveBadge: 'PROXY',
    sessionDirectBadge: 'Direct / Tanpa Proxy',
    sessionCheckIpBtn: 'Cek IP',
    sessionCheckingIp: 'Mengecek...',
    sessionIpUnknown: 'Lokasi IP belum diperiksa',
    sessionBandwidthLabel: 'Pemakaian Data',
    inboxLinkPreviewLoading: 'Memuat pratinjau tautan...',
    inboxOpenLink: 'Buka Tautan',
    sysMonTitle: 'Monitoring Hardware & Bandwidth Sesi',
    sysMonSubtitle: 'Statistik real-time CPU, Memory, VGA/GPU, Jaringan Lokal, serta penggunaan internet per seluruh sesi WhatsApp.',
    sysMonLive: 'Live 2s',
    sysMonCpu: 'Penggunaan CPU',
    sysMonMemory: 'Memory (RAM)',
    sysMonGpu: 'VGA / GPU',
    sysMonLocalNet: 'Jaringan Lokal',
    sysMonSessionBw: 'Bandwidth Internet Seluruh Sesi',
    sysMonGpuUnsupported: 'Sensor beban % GPU tidak diekspos oleh OS/driver',
    sysMonDownloadRate: 'Unduh (RX)',
    sysMonUploadRate: 'Unggah (TX)',
    sysMonTotalTraffic: 'Total Trafik',
  },
  en: {
    brand: 'WANTAP',
    navAria: 'Main navigation',
    navTools: 'All Tools',
    navSend: 'Send Message',
    navInbox: 'Inbox',
    navSessions: 'Multi Session',
    navFixes: 'Fix Code',
    online: 'Online',
    installPc: 'Install PC',
    serverUrl: 'Server URL',
    qrAlt: 'WhatsApp QR Code',
    qrConnected: 'Connected',
    qrNeedLocal: 'Local Engine Required',
    qrWaiting: 'Waiting for QR',
    waStatusLabel: 'WhatsApp Status:',
    useLocalhost: 'Use localhost:3000',
    openFixes: 'Open Fix Code',
    connectLocal: 'Connect Local Server',
    refreshQr: 'Refresh QR',
    linkMethodQr: 'Scan QR Code',
    linkMethodPhone: 'Link with Phone Number',
    pairingPhoneLabel: 'WhatsApp Phone Number (with country code)',
    pairingPhonePlaceholder: 'Example: +6281234567890 or 081234567890',
    pairingGetCode: 'Get WhatsApp Code',
    pairingGettingCode: 'Requesting code...',
    pairingRefreshCode: 'Refresh Phone Code',
    pairingRefreshingCode: 'Refreshing...',
    pairingOver5MinHint: 'Over 5 min — click Refresh Phone Code or wait for automatic watchdog recovery.',
    pairingTimerLabel: (sec) => {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return `Elapsed ${m}:${String(s).padStart(2, '0')}`;
    },
    pairingCodeLabel: 'Manual WhatsApp Pairing Code (enter on your phone)',
    pairingStepsHint: 'Open WhatsApp on your phone > Linked Devices > Link a Device > Link with phone number instead > enter the 8-character code above manually.',
    pairingInvalidPhone: 'Enter a valid WhatsApp phone number (example: +6281234567890).',
    pairingNeedLocalHint: 'Run the local server (npm start) to request a manual WhatsApp pairing code.',
    logout: 'Logout',
    logoutTitle: 'Logout WhatsApp Session',
    logoutDesc: 'The active session will be closed and you will need to scan the QR Code again.',
    destroySession: 'Destroy Session',
    destroyTitle: 'Destroy Session & Cache',
    destroyDesc: 'All saved session data will be deleted and a new QR pairing will start.',
    clearCache: 'Clear Cache',
    clearCacheTitle: 'Clear Web Cache',
    clearCacheDesc: 'Delete the .wwebjs_cache folder without disconnecting your WhatsApp session.',
    clearCacheBtn: 'Clear',
    profileTitle: 'WhatsApp Profile Info Lookup',
    profileSubtitle: 'Enter a full phone number with country code (example: +6281234567890).',
    search: 'Search',
    noPhoto: 'NO PHOTO',
    registered: 'Registered on WhatsApp',
    notRegistered: 'Not Registered',
    openWaMe: 'Open wa.me',
    viewPhoto: 'View photo',
    localGenTitle: 'Local Number Generator (ID)',
    localGenSubtitle: '4–6 char prefix (+ only at start), 2-digit HLR code, BigInt range.',
    prefixLabel: 'Prefix (4–6 Characters)',
    hlrLabel: 'Operator/HLR Code (2 Digits)',
    startFrom: 'Start From',
    endAt: 'End At',
    prefixPreview: 'Prefix',
    hlrEstimate: 'HLR Estimate',
    simulation: 'Simulated',
    generate: 'Generate',
    copy: 'Copy',
    copied: 'Copied',
    clear: 'Clear',
    output: 'Output',
    sendToChecker: 'Send to Checker',
    localOutputPlaceholder: 'Generated local numbers will appear here...',
    noNumbersToDownload: 'No numbers available to download.',
    hlrMapTitle: 'Province HLR Map (Simulated)',
    searchProvince: 'Search province...',
    intGenTitle: 'International Number Generator',
    intGenSubtitle: 'Enter a country code without + or click a country from the list.',
    countryCode: 'Country Code',
    country: 'Country',
    other: 'Other',
    intOutputPlaceholder: 'Generated international numbers will appear here...',
    countryMapTitle: 'Country Code Map (Simulated)',
    searchCountry: 'Search country/code...',
    instantTitle: 'Instant Number Checker',
    instantSubtitle: 'Enter phone numbers (one per line) for real-time WhatsApp checks or fast wa.me formatting & validation.',
    checkOnWa: 'Check on WhatsApp',
    formatValidate: 'Quick Format & Validate',
    pause: 'Pause',
    resume: 'Resume',
    continueBtn: 'Continue',
    stop: 'Stop',
    cancel: 'Cancel',
    formatResultTitle: 'Format & wa.me Link Results',
    colNo: 'No.',
    colOriginal: 'Original',
    colValidation: 'Validation',
    colLink: 'Link',
    colPhone: 'Phone Number',
    colStatus: 'Status',
    colDetail: 'Details',
    colPhoto: 'Photo',
    valid: 'Valid',
    invalid: 'Invalid',
    found: 'Found',
    foundWithPhoto: 'Found (With Photo)',
    foundWithoutPhoto: 'Found (Without Photo)',
    notFound: 'Not Found',
    download: 'Download',
    registeredPlaceholder: 'Registered numbers...',
    registeredWithPhotoPlaceholder: 'Active numbers with profile photo...',
    registeredWithoutPhotoPlaceholder: 'Active numbers without profile photo...',
    notRegisteredPlaceholder: 'Unregistered numbers...',
    statusExists: 'Available',
    statusNotExists: 'Not Found',
    statusError: 'Error / Check Failed',
    massTitle: 'Bulk File Checker (.txt)',
    massSubtitle: 'Upload a .txt file with one phone number per line for automated bulk scanning.',
    pickTxtFile: 'Choose number list file (.txt)...',
    checkFile: 'Check File',
    uploading: 'Uploading',
    sendTitle: 'Sequential Message Sender (Max. 10 Numbers)',
    sendSubtitle: 'Enter up to 10 recipient numbers (one per line) and a message. Messages are sent sequentially from the 1st number to the last.',
    sendEngineNote: 'Sending real WhatsApp messages requires a local server.js with whatsapp-web.js & Chromium. Download the fix files in the Fix Code tab or point Server URL to your local server.',
    sendNumbersLabel: 'Recipient Numbers (1 per line)',
    sendNumbersPlaceholder: '+6281234567890\n081234567891\n081234567892\n...max 10 lines',
    sendExceeded: (extra) => `Exceeds the 10-number limit. Remove ${extra} line(s) first.`,
    sendFormatNote: 'Local (08...) or international (+62...) numbers are automatically normalized to E.164 when sent.',
    sendMessageLabel: 'Message',
    sendChars: (n) => `${n} characters`,
    sendMessagePlaceholder: 'Write the message to send to all numbers on the left...',
    sendDelayNote: 'Set a manual delay (seconds) before sending to the next number.',
    sendDelayLabel: 'Delay per Number (Seconds)',
    sendDelayUnit: 'sec',
    sendDelayHint: 'Range 0 – 300 seconds. Example: 5 sec waits 5 seconds before moving to the next number.',
    sendDelayDynamicNote: (sec) =>
      sec <= 0
        ? 'No delay — messages are sent sequentially right away.'
        : `Messages are sent one by one with a ${sec} second delay between numbers.`,
    sendBtn: 'Send',
    sendBtnCount: (n) => `Send (${n} Numbers)`,
    sendProgressTitle: 'Sequential Send Progress',
    colTargetNumber: 'Recipient',
    sendSent: 'Sent',
    sendFailed: 'Failed',
    sendSending: 'Sending...',
    sendWaiting: 'Waiting delay',
    sendWaitingSec: (sec) => `Wait ${sec}s`,
    sendPending: 'Pending',
    sessionSelectLabel: 'Select WhatsApp Session',
    sessionsTitle: 'Multi WhatsApp Sessions (Max. 6)',
    sessionsSubtitle: 'Manage up to 6 separate WhatsApp accounts via QR Code scan or phone number pairing. If the active session drops unexpectedly, the app automatically switches to another previously connected session.',
    sessionMaxHint: 'Max. 6 isolated sessions',
    sessionSlotLabel: (n) => `Session ${n}`,
    sessionActiveBadge: 'Active',
    sessionConnectedBadge: 'Connected',
    sessionWaitingQrBadge: 'Waiting QR',
    sessionConnectingBadge: 'Connecting',
    sessionDisconnectedBadge: 'Disconnected',
    sessionAuthFailedBadge: 'Auth Failed',
    sessionSavedBadge: 'Saved',
    sessionEmptyBadge: 'Empty',
    sessionSwitchBtn: 'Use This Session',
    sessionActiveNowLabel: 'Currently Active',
    sessionConnectBtn: 'Start / Link',
    sessionReconnectBtn: 'Reconnect',
    sessionLogoutBtn: 'Logout',
    sessionDeleteBtn: 'Reset / Delete',
    sessionRenameBtn: 'Rename',
    sessionRenamePlaceholder: 'Session label...',
    sessionSaveNameBtn: 'Save',
    sessionFailoverTitle: 'Automatic Session Failover',
    sessionFailoverDismiss: 'Dismiss notice',
    sessionDeleteTitle: 'Reset & Delete Session',
    sessionDeleteDesc: (label) => `All saved login data for "${label}" will be removed from the local server.`,
    sessionLogoutTitle: 'Logout WhatsApp Session',
    sessionLogoutDesc: (label) => `Session "${label}" will be logged out manually without triggering auto-failover.`,
    sessionQrTab: 'QR Code',
    sessionPairingTab: 'Phone Number',
    sessionNoNumber: 'No linked number yet',
    sessionLastConnectedLabel: 'Last connected',
    sessionSwitchHint: 'Pick a session to switch accounts across All Tools, Send Message, and Inbox.',
    sessionAutoFailoverNote: 'Auto-failover enabled: on sudden disconnect, the app switches to another ready or previously connected account.',
    sessionWaitingQrHint: 'Click "Start / Link" to generate a QR Code or use phone number pairing.',
    sessionRefreshQr: 'Refresh QR',
    sessionAuthProgressTitle: 'Linking Progress',
    sessionAuthStageStarting: 'Opening Chromium browser...',
    sessionAuthStageLoadingWa: 'Loading WhatsApp Web...',
    sessionAuthStageQrReady: 'QR code ready to scan',
    sessionAuthStagePairingReq: 'Requesting phone pairing code...',
    sessionAuthStagePairingReady: '8-character pairing code ready',
    sessionAuthStageAuthenticated: 'Authenticated on phone — preparing session...',
    sessionAuthStageSyncing: 'Syncing WhatsApp Web...',
    sessionAuthStageReconnecting: 'Reconnecting automatically...',
    sessionAuthStageError: 'Linking failed',
    toastDefaultTitleSuccess: 'Success',
    toastDefaultTitleInfo: 'Notification',
    toastDefaultTitleWarning: 'Auto Recovery',
    toastDefaultTitleError: 'Error',
    notifLogBtnLabel: 'Notifications',
    notifLogTitle: 'Notification & Error Log',
    notifLogSubtitle: 'History of all system alerts, auto-recovery actions, and errors.',
    notifLogTabAll: 'All',
    notifLogTabError: 'Errors',
    notifLogTabWarning: 'Warnings',
    notifLogTabInfo: 'Info',
    notifLogMarkRead: 'Mark Read',
    notifLogClearAll: 'Clear All',
    notifLogEmpty: 'No notifications or errors logged yet.',
    inboxLoadingTitle: 'WhatsApp Web',
    inboxLoadingDefault: 'Connecting and loading conversations...',
    inboxChatUnit: 'chats',
    inboxChatHeading: 'Chats',
    inboxStartPhoneTitle: 'Start chat by phone number',
    inboxRefreshTitle: 'Refresh chat list',
    inboxOpenWebTitle: 'Open web.whatsapp.com in a new tab (WhatsApp blocks iframes)',
    inboxPhonePlaceholder: 'Phone: +62812...',
    inboxOpenBtn: 'Open',
    inboxSearchPlaceholder: 'Search or start new chat',
    inboxClearSearch: 'Clear search',
    inboxFilterAll: 'All',
    inboxFilterUnread: 'Unread',
    inboxFilterGroups: 'Groups',
    inboxFilterCalls: 'Calls',
    inboxCallsTitle: 'Call History',
    inboxNoCalls: 'No call logs recorded yet.',
    inboxLoadingCalls: 'Loading call logs...',
    inboxCallMissedVoice: 'Missed voice call',
    inboxCallMissedVideo: 'Missed video call',
    inboxCallIncomingVoice: 'Incoming voice call',
    inboxCallIncomingVideo: 'Incoming video call',
    inboxCallOutgoingVoice: 'Outgoing voice call',
    inboxCallOutgoingVideo: 'Outgoing video call',
    inboxCallVoice: 'Voice call',
    inboxCallVideo: 'Video call',
    inboxCallOpenChat: 'Open chat',
    inboxAckPending: 'Pending',
    inboxAckSent: 'Sent to server',
    inboxAckDelivered: 'Delivered',
    inboxAckRead: 'Read / played',
    inboxAckFailed: 'Failed to send',
    inboxNeedQrPrefix: 'Scan the WhatsApp QR Code first in the',
    inboxNeedQrSuffix: 'tab to open your chats.',
    inboxNoChats: 'No conversations found.',
    inboxNoMessages: 'No messages yet',
    inboxWelcomeTitle: 'Live WhatsApp Web',
    inboxWelcomeDesc: 'Pick a conversation on the left or click the add contact icon to open a specific phone number. Chat history, calls, photos, videos, stickers, voice notes, documents, and replies connect directly to your WhatsApp account.',
    inboxOpenByPhone: 'Open Chat by Phone',
    inboxOpenWaWeb: 'Open web.whatsapp.com',
    inboxIframeNote: 'The official web.whatsapp.com blocks iframes (X-Frame-Options: DENY), so this interface displays your WhatsApp session directly.',
    inboxBackToList: 'Back to chat list',
    inboxGroup: 'WhatsApp Group',
    inboxContact: 'WhatsApp Contact',
    inboxReloadMessages: 'Reload messages',
    inboxLoadingOlder: 'Loading history...',
    inboxLoadOlder: 'Load older messages',
    inboxLoadingMessages: 'Loading message history...',
    inboxNoHistory: 'No message history in this conversation yet.',
    inboxYou: 'You',
    inboxChatPhoto: 'Chat Photo',
    inboxZoomPhoto: 'Click to enlarge photo',
    inboxLoadingPhoto: 'Loading photo...',
    inboxReloadPhoto: 'Reload photo',
    inboxLoadPhoto: 'Load Photo',
    inboxSticker: 'Sticker',
    inboxLoadingSticker: 'Loading sticker...',
    inboxReloadSticker: 'Reload sticker',
    inboxLoadSticker: 'Load Sticker',
    inboxDownloadVideo: 'Download Video',
    inboxDownloadingVideo: 'Downloading video...',
    inboxReloadVideo: 'Reload Video',
    inboxLoadVideo: 'Play / Load Video',
    inboxLoadingAudio: 'Loading audio...',
    inboxPlayAudio: 'Play Voice Message',
    inboxDownloadDoc: 'Download Document',
    inboxDownloadingDoc: 'Downloading...',
    inboxReply: 'Reply',
    inboxReplyThis: 'Reply to this message',
    inboxReplyingTo: 'Replying to:',
    inboxMessageWord: 'Message',
    inboxCancelQuote: 'Cancel reply quote',
    inboxAttachTitle: 'Attach image, video, audio, or document',
    inboxAttachImage: 'Image / Photo',
    inboxAttachVideo: 'Video',
    inboxAttachAudio: 'Audio File',
    inboxAttachDocument: 'Document',
    inboxRecordVoice: 'Record voice note',
    inboxStopRecord: 'Stop & attach voice',
    inboxCancelRecord: 'Cancel recording',
    inboxRecordingLabel: 'Recording voice...',
    inboxCaptionPlaceholder: 'Add a caption (optional)...',
    inboxSendMedia: 'Send attachment',
    inboxCancelMedia: 'Cancel attachment',
    inboxMediaTooLarge: 'Maximum file size is 20 MB.',
    inboxMicDenied: 'Microphone permission denied or unavailable in this browser.',
    inboxVoiceNoteName: 'Voice Note',
    inboxTypeMessage: 'Type a message',
    inboxSendMessage: 'Send message',
    inboxEmojiTitle: 'Choose Emoji',
    inboxSearchEmojiPlaceholder: 'Search emoji...',
    inboxNoEmojiFound: 'No emojis found',
    inboxCategorySmileys: 'Smileys & Emotion',
    inboxCategoryPeople: 'People & Body',
    inboxCategoryAnimals: 'Animals & Nature',
    inboxCategoryFood: 'Food & Drink',
    inboxCategoryActivities: 'Activities & Sports',
    inboxCategoryTravel: 'Travel & Places',
    inboxCategoryObjects: 'Objects & Tech',
    inboxCategorySymbols: 'Symbols & Flags',
    inboxToday: 'Today',
    inboxYesterday: 'Yesterday',
    menuLabel: 'Menu',
    inboxDropTitle: 'Drop files here to preview & send',
    inboxDropSubtitle: 'Supports photos, videos, voice/audio notes, or documents (max. 20 MB)',
    inboxSendAsDocToggle: 'Send as document',
    inboxFileUnsupported: 'Unsupported or unsafe file format (SVG/HTML blocked).',
    inboxPreviewTitle: 'Attachment Preview',
    inboxOnlineNow: 'online',
    inboxTypingNow: 'typing...',
    inboxRecordingVoiceNow: 'recording audio...',
    inboxLastSeenToday: (time) => `last seen today at ${time}`,
    inboxLastSeenYesterday: (time) => `last seen yesterday at ${time}`,
    inboxLastSeenDate: (dateTime) => `last seen ${dateTime}`,
    inboxOfflineHidden: 'Offline · last seen hidden',
    inboxCheckingStatus: 'Checking active status...',
    inboxVideoPreviewHint: 'Video preview',
    inboxParticipantsCount: (n) => `${n} participants`,
    inboxMsgInfoTitle: 'Message Info',
    inboxSentAtLabel: 'Sent to server',
    inboxDeliveredAtLabel: 'Delivered',
    inboxReadAtLabel: 'Read / Viewed',
    inboxWaitingReceipt: 'Waiting for recipient receipt',
    inboxLoadingMsgInfo: 'Loading delivery & read receipts...',
    inboxViewMsgInfo: 'View delivery & read timestamps',
    inboxReadByRecipients: 'Read by',
    inboxDeliveredToRecipients: 'Delivered to',
    inboxRemainingCount: (n) => `and ${n} more remaining`,
    fixesRunTitle: 'Quick Automatic Setup (Windows / Linux / macOS)',
    fixesRunIntro: 'In the main project, simply run these commands. The script detects your OS and installed browser (Chrome, Edge, Brave, or Chromium), installs the WhatsApp module if missing, and rebuilds the app:',
    fixesStandaloneIntro: 'If you use the 3 standalone files below (fixed-standalone folder), enter that folder and run npm install && npm start. Once running, open http://localhost:3000 directly or click Server URL and choose Use localhost:3000.',
    fixesFilesTitle: 'Ready-to-Use Code Files',
    fixesFilesSubtitle: 'Inspect, copy, or download the fixed files directly.',
    fixesCopyCode: 'Copy Code',
    fixesDownload: 'Download',
    fixesLoadingCode: 'Loading file contents...',
    fixesListTitle: (n) => `Fixed Bugs (${n})`,
    fixesListSubtitle: 'Changes across server.js, index.html, and package.json.',
    fixesAll: 'All',
    fixesProblem: 'Problem:',
    fixesFix: 'Fix:',
    close: 'Close',
    serverModalTitle: 'Backend Server URL Settings',
    serverModalDesc: 'Point to the local server running server.js (example: http://localhost:3000).',
    serverInputLabel: 'Socket.IO Server Address',
    useDefault: 'Use default',
    saveConnect: 'Save & Connect',
    installIosTitle: 'Install on iPhone / iPad',
    installDesktopTitle: 'Install as PC Desktop App',
    installIosStep1: 'Tap the Share button in Safari.',
    installIosStep2: 'Scroll down and choose Add to Home Screen.',
    installDesktopIntro: 'This browser is blocking the automatic install prompt (common inside previews). To install directly on your PC:',
    installDesktopStep1: 'Copy the app URL and open it in a new Google Chrome or Microsoft Edge tab.',
    installDesktopStep2: 'Click Install PC at the top right, or click the install icon in the browser address bar.',
    installDesktopStep3: 'Click Install — the app will appear on your Desktop / Start Menu in its own window.',
    urlCopied: 'URL Copied',
    copyAppUrl: 'Copy App URL',
    gotIt: 'Got it',
    photoPreviewSub: 'WhatsApp Photo Preview',
    photoCloseTitle: 'Close (Esc)',
    photoPrev: 'Previous photo',
    photoNext: 'Next photo',
    photoLoadError: 'Unable to display image.',
    openChat: 'Open Chat',
    originalImage: 'Original Image',
    back: 'Back',
    next: 'Next',
    offlineNotice: 'Offline Mode — Saved interface remains available.',
    themeLight: 'Light',
    themeDark: 'Dark',
    themeToggleToLight: 'Switch to light theme',
    themeToggleToDark: 'Return to original dark theme',
    profileDisplayName: 'Display Name',
    profilePushname: 'WA Profile Name (Pushname)',
    profileSavedName: 'Saved Contact Name',
    profileVerifiedName: 'Verified Business Name',
    profileAbout: 'WhatsApp About / Status Bio',
    profileAboutEmpty: 'About/bio is hidden by privacy settings or empty',
    profileAboutUpdated: 'Updated',
    profileAccountType: 'Account Type',
    profilePersonal: 'Personal Account',
    profileBusiness: 'WhatsApp Business',
    profileEnterprise: 'WhatsApp Enterprise',
    profileInContacts: 'In Saved Contacts',
    profileCommonGroups: 'Mutual Groups',
    profileBizCategory: 'Business Category',
    profileBizDesc: 'Business Description',
    profileBizEmail: 'Business Email',
    profileBizWebsite: 'Website',
    profileBizAddress: 'Office / Business Address',
    profileBizLabels: 'Business Labels',
    profileBizHours: 'Office / Business Hours',
    profileBizOpenNow: 'Open Now',
    profileBizClosedNow: 'Closed Now',
    profileBizOpen24h: 'Open 24 Hours',
    profileBizAppointment: 'By Appointment',
    profileBizClosedDay: 'Closed',
    profileBizHoursEmpty: 'Opening hours not listed by this business',
    profileNameHidden: 'Profile name unavailable / restricted by WhatsApp privacy',
    inboxAlbumMoreUnopened: (n: number) => `${n} more photos unopened`,
    inboxAlbumPhotosCount: (n: number) => `${n} photos`,
    profileJid: 'WhatsApp JID',
    profileBlocked: 'Blocked',
    yesWord: 'Yes',
    noWord: 'No',
    uiBtnLabel: 'UI',
    uiPanelTitle: 'UI Color Settings',
    uiPanelSubtitle: 'Toggle light/dark mode and customize colors freely from the full spectrum.',
    uiThemeModeLabel: 'Base Mode',
    uiColorBox: 'Box Color',
    uiColorButton: 'Button Color',
    uiColorBg: 'Background Color',
    uiColorText: 'Font / Text Color',
    uiColorReset: 'Reset Default',
    uiColorDefault: 'Default',
    uiPresetLabel: 'Quick Spectrum',
    npmUpdateTitle: 'Update NPM Packages on Server',
    npmUpdateSubtitle: 'Runs npm update directly on the server to update application dependencies.',
    npmUpdateBtn: 'Update NPM',
    npmUpdatingBtn: 'Updating packages...',
    npmUpdateSuccess: 'Server NPM packages updated successfully.',
    npmUpdateFailed: 'Failed to update server NPM packages.',
    setupStartBtn: 'npm run setup && npm start',
    setupStartingBtn: 'Running setup & restarting...',
    installLegacyBtn: 'npm install --no-save --legacy-peer-deps',
    installLegacyRunningBtn: 'Installing with legacy-peer-deps...',
    npmBuildBtn: 'npm run build',
    npmBuildingBtn: 'Building project...',
    npmBuildSuccess: 'npm run build completed successfully.',
    npmBuildFailed: 'npm run build failed.',
    inboxRepairingTitle: 'Repairing WhatsApp Web connection',
    inboxRepairingSubtitle: 'Automatically recovering & reloading your chat list...',
    inboxRetryNowBtn: 'Retry Now',
    inboxE2eeFooter: 'End-to-end encrypted via your WhatsApp session',
    gitUpdateBtn: 'Update Version',
    gitUpdatingBtn: 'Updating from GitHub...',
    gitUpdateSuccess: 'Latest version from GitHub applied successfully.',
    gitUpdateFailed: 'Failed to update version from GitHub.',
    inboxFabTabContacts: 'Contacts',
    inboxFabTabAddContact: 'Add',
    inboxFabTabNewGroup: 'New Group',
    inboxContactsSearchPlaceholder: 'Search contact name or phone...',
    inboxContactsEmpty: 'No contacts found yet.',
    inboxContactsLoading: 'Loading contacts...',
    inboxAddContactNamePlaceholder: 'Contact name (e.g. John)',
    inboxAddContactPhonePlaceholder: 'Phone number (+62812...)',
    inboxSaveContactBtn: 'Save Contact',
    inboxSaveAndChatBtn: 'Save & Chat',
    inboxGroupNamePlaceholder: 'New group name...',
    inboxGroupAddPhonePlaceholder: 'Add phone manually (+628...)',
    inboxCreateGroupBtn: 'Create Group',
    inboxGroupSelectedLabel: 'Participants selected',
    inboxFilterStories: 'Story',
    inboxStoriesTitle: 'Status / Stories',
    inboxStoriesEmpty: 'No active status/stories right now.',
    inboxStoriesLoading: 'Loading stories...',
    inboxStoryRecent: 'Recent Updates',
    inboxStoryViewed: 'Viewed Updates',
    pkgStatusInstalled: 'WhatsApp modules installed',
    pkgStatusMissing: 'Modules not installed on server',
    sessionEverConnectedQrHint: 'This session was previously linked — click Refresh QR to retry reconnecting, or scan the QR if WhatsApp asks to re-link.',
    inboxNewChatFabTitle: 'Start New Chat',
    inboxNewChatPopoverTitle: 'Start New Chat',
    sessionProxyTitle: 'Session Proxy Settings',
    sessionProxyDirect: 'Direct (No Proxy)',
    sessionProxyHostPlaceholder: 'Proxy Host / IP (e.g. 127.0.0.1)',
    sessionProxyPortPlaceholder: 'Port',
    sessionProxyUserPlaceholder: 'Username (optional)',
    sessionProxyPassPlaceholder: 'Password (optional)',
    sessionProxySaveConnect: 'Save & Connect',
    sessionProxySaveOnly: 'Save Proxy',
    sessionProxyActiveBadge: 'PROXY',
    sessionDirectBadge: 'Direct / No Proxy',
    sessionCheckIpBtn: 'Check IP',
    sessionCheckingIp: 'Checking...',
    sessionIpUnknown: 'Exit IP not checked yet',
    sessionBandwidthLabel: 'Data Usage',
    inboxLinkPreviewLoading: 'Loading link preview...',
    inboxOpenLink: 'Open Link',
    sysMonTitle: 'Hardware & Multi-Session Bandwidth Monitor',
    sysMonSubtitle: 'Real-time CPU, Memory, GPU/VGA, Local Network graphs and live internet bandwidth usage across all WhatsApp sessions.',
    sysMonLive: 'Live 2s',
    sysMonCpu: 'CPU Usage',
    sysMonMemory: 'Memory (RAM)',
    sysMonGpu: 'GPU / VGA',
    sysMonLocalNet: 'Local Network',
    sysMonSessionBw: 'Per-Session Internet Bandwidth',
    sysMonGpuUnsupported: 'Live GPU utilization % is not exposed by OS/driver',
    sysMonDownloadRate: 'Download (RX)',
    sysMonUploadRate: 'Upload (TX)',
    sysMonTotalTraffic: 'Total Traffic',
  },
};

export function translateServerStatus(text: string, lang: Lang): string {
  if (lang === 'id' || !text) return text;
  const exactMap: Record<string, string> = {
    'Menghubungkan...': 'Connecting...',
    'Menghubungkan ke server Socket.IO...': 'Connecting to Socket.IO server...',
    'Engine Lokal Diperlukan': 'Local Engine Required',
    'Terhubung': 'Connected',
    'Siap': 'Ready',
    'Siap digunakan': 'Ready to use',
    'Menunggu QR': 'Waiting for QR',
    'Menunggu QR Code': 'Waiting for QR Code',
    'Menunggu pindai QR': 'Waiting for QR scan',
    'Terputus': 'Disconnected',
    'Inisialisasi': 'Initializing',
    'WhatsApp Terhubung': 'WhatsApp Connected',
    'WhatsApp client terhubung dan siap!': 'WhatsApp client connected and ready!',
    'Sesi berakhir': 'Session ended',
    'Memuat...': 'Loading...',
    'Menyegarkan daftar percakapan dari WhatsApp...': 'Refreshing conversations from WhatsApp...',
    'Memuat daftar percakapan dari WhatsApp...': 'Loading conversations from WhatsApp...',
    'Mengambil daftar chat dari WhatsApp...': 'Fetching chat list from WhatsApp...',
    'Daftar chat selesai dimuat.': 'Chat list loaded.',
  };
  if (exactMap[text]) return exactMap[text];
  if (text.startsWith('Memproses chat')) {
    return text.replace('Memproses chat', 'Processing chats').replace('dari', 'of');
  }
  if (text.startsWith('Paket whatsapp-web.js belum terpasang')) {
    return 'whatsapp-web.js is not installed on this server. Run `npm run setup && npm start` on your computer (Windows / Linux / macOS) for automatic install & browser detection, OR run `cd fixed-standalone && npm install && npm start` and open http://localhost:3000.';
  }
  if (text.startsWith('Sedang menyiapkan koneksi WhatsApp')) {
    return 'Preparing WhatsApp connection and waiting for QR Code...';
  }
  if (text.startsWith('LOGOUT — Sesi berakhir')) {
    return 'LOGOUT — Session ended. Preparing a new QR Code...';
  }
  if (text.startsWith('Sesi browser WhatsApp terputus')) {
    return 'WhatsApp browser session disconnected. Preparing to reconnect...';
  }
  if (text.startsWith('Logout berhasil oleh pengguna')) {
    return 'Logged out successfully by user.';
  }
  if (text.startsWith('Sesi dan cache berhasil dihapus')) {
    return 'Session and cache cleared. Preparing a new QR Code...';
  }
  if (text.startsWith('Koneksi terputus')) {
    return text.replace('Koneksi terputus', 'Disconnected');
  }
  if (text.startsWith('Terdaftar via ')) {
    return text.replace('Terdaftar via ', 'Registered via ');
  }
  if (text.startsWith('Tidak terdaftar (')) {
    return text.replace('Tidak terdaftar (', 'Not registered (');
  }
  if (text.startsWith('Gagal menginisialisasi')) {
    return text.replace('Gagal menginisialisasi klien WhatsApp', 'Failed to initialize WhatsApp client');
  }
  return text;
}
