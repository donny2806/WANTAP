export interface ProvinceItem {
  name: string;
  id: string;
}

export interface CountryCodeItem {
  name: string;
  id: string;
  code: string;
}

export interface BugFixItem {
  id: string;
  file: 'server.js' | 'index.html' | 'package.json';
  severity: 'Kritis' | 'Tinggi' | 'Sedang';
  title: string;
  problem: string;
  fix: string;
}

export const PROVINCES: ProvinceItem[] = [
  { name: 'Aceh', id: 'aceh' },
  { name: 'Sumatera Utara', id: 'sumatera-utara' },
  { name: 'Sumatera Barat', id: 'sumatera-barat' },
  { name: 'Riau', id: 'riau' },
  { name: 'Kepulauan Riau', id: 'kepulauan-riau' },
  { name: 'Jambi', id: 'jambi' },
  { name: 'Sumatera Selatan', id: 'sumatera-selatan' },
  { name: 'Bengkulu', id: 'bengkulu' },
  { name: 'Lampung', id: 'lampung' },
  { name: 'Kepulauan Bangka Belitung', id: 'kepulauan-bangka-belitung' },
  { name: 'Banten', id: 'banten' },
  { name: 'Jawa Barat', id: 'jawa-barat' },
  { name: 'DKI Jakarta', id: 'dki-jakarta' },
  { name: 'Jawa Tengah', id: 'jawa-tengah' },
  { name: 'DI Yogyakarta', id: 'di-yogyakarta' },
  { name: 'Jawa Timur', id: 'jawa-timur' },
  { name: 'Bali', id: 'bali' },
  { name: 'Nusa Tenggara Barat', id: 'nusa-tenggara-barat' },
  { name: 'Nusa Tenggara Timur', id: 'nusa-tenggara-timur' },
  { name: 'Kalimantan Barat', id: 'kalimantan-barat' },
  { name: 'Kalimantan Tengah', id: 'kalimantan-tengah' },
  { name: 'Kalimantan Selatan', id: 'kalimantan-selatan' },
  { name: 'Kalimantan Timur', id: 'kalimantan-timur' },
  { name: 'Kalimantan Utara', id: 'kalimantan-utara' },
  { name: 'Sulawesi Utara', id: 'sulawesi-utara' },
  { name: 'Gorontalo', id: 'gorontalo' },
  { name: 'Sulawesi Tengah', id: 'sulawesi-tengah' },
  { name: 'Sulawesi Barat', id: 'sulawesi-barat' },
  { name: 'Sulawesi Selatan', id: 'sulawesi-selatan' },
  { name: 'Sulawesi Tenggara', id: 'sulawesi-tenggara' },
  { name: 'Maluku Utara', id: 'maluku-utara' },
  { name: 'Maluku', id: 'maluku' },
  { name: 'Papua Barat Daya', id: 'papua-barat-daya' },
  { name: 'Papua Barat', id: 'papua-barat' },
  { name: 'Papua Tengah', id: 'papua-tengah' },
  { name: 'Papua Pegunungan', id: 'papua-pegunungan' },
  { name: 'Papua Selatan', id: 'papua-selatan' },
  { name: 'Papua', id: 'papua' },
  { name: 'Lainnya', id: 'lainnya' },
];

export const HLR_PROVINCE_MAP: Record<string, string> = {
  '10': 'dki-jakarta', '11': 'dki-jakarta', '12': 'dki-jakarta', '13': 'dki-jakarta', '14': 'dki-jakarta',
  '15': 'jawa-barat', '16': 'jawa-barat', '17': 'jawa-barat', '18': 'jawa-barat', '19': 'jawa-barat',
  '20': 'jawa-barat', '21': 'jawa-barat', '22': 'jawa-barat', '23': 'jawa-barat', '24': 'jawa-barat',
  '25': 'jawa-barat', '26': 'jawa-barat', '27': 'jawa-barat', '28': 'jawa-barat', '29': 'jawa-barat',
  '30': 'jawa-barat', '31': 'jawa-barat', '32': 'jawa-barat',
  '33': 'jawa-tengah', '34': 'jawa-tengah', '35': 'jawa-tengah', '36': 'jawa-tengah', '37': 'jawa-tengah', '38': 'jawa-tengah',
  '39': 'jawa-timur', '40': 'jawa-timur', '41': 'jawa-timur', '42': 'jawa-timur', '43': 'jawa-timur',
  '44': 'bali', '45': 'bali', '46': 'bali', '47': 'bali',
  '48': 'kalimantan-barat', '49': 'kalimantan-barat', '50': 'kalimantan-barat', '51': 'kalimantan-barat',
  '52': 'kalimantan-barat', '53': 'kalimantan-barat', '54': 'kalimantan-barat', '55': 'kalimantan-barat',
  '56': 'kalimantan-barat', '57': 'kalimantan-barat', '58': 'kalimantan-barat', '59': 'kalimantan-barat',
  '60': 'sumatera-utara', '61': 'sumatera-utara', '62': 'sumatera-utara', '63': 'sumatera-utara',
  '64': 'sumatera-utara', '65': 'sumatera-utara', '66': 'sumatera-utara', '67': 'sumatera-utara', '68': 'sumatera-utara',
  '69': 'riau', '70': 'riau', '71': 'riau', '72': 'riau', '73': 'riau', '74': 'riau',
  '75': 'sumatera-selatan', '76': 'sumatera-selatan', '77': 'sumatera-selatan', '78': 'sumatera-selatan',
  '79': 'sumatera-selatan', '80': 'sumatera-selatan', '81': 'sumatera-selatan', '82': 'sumatera-selatan',
  '83': 'sumatera-selatan', '84': 'sumatera-selatan', '85': 'sumatera-selatan', '86': 'sumatera-selatan',
  '87': 'sulawesi-selatan', '88': 'sulawesi-selatan', '89': 'sulawesi-selatan', '90': 'sulawesi-selatan',
  '91': 'sulawesi-selatan', '92': 'sulawesi-selatan', '93': 'sulawesi-selatan', '94': 'sulawesi-selatan',
  '95': 'sulawesi-selatan', '96': 'sulawesi-selatan',
  '97': 'papua', '98': 'papua', '99': 'papua',
};

export const COUNTRY_CODES: CountryCodeItem[] = [
  { name: 'Amerika Serikat / Kanada', id: 'us-ca', code: '1' },
  { name: 'Rusia', id: 'ru', code: '7' },
  { name: 'Mesir', id: 'eg', code: '20' },
  { name: 'Afrika Selatan', id: 'za', code: '27' },
  { name: 'Yunani', id: 'gr', code: '30' },
  { name: 'Belanda', id: 'nl', code: '31' },
  { name: 'Belgia', id: 'be', code: '32' },
  { name: 'Prancis', id: 'fr', code: '33' },
  { name: 'Spanyol', id: 'es', code: '34' },
  { name: 'Hungaria', id: 'hu', code: '36' },
  { name: 'Italia', id: 'it', code: '39' },
  { name: 'Rumania', id: 'ro', code: '40' },
  { name: 'Swiss', id: 'ch', code: '41' },
  { name: 'Austria', id: 'at', code: '43' },
  { name: 'Britania Raya', id: 'uk', code: '44' },
  { name: 'Denmark', id: 'dk', code: '45' },
  { name: 'Swedia', id: 'se', code: '46' },
  { name: 'Norwegia', id: 'no', code: '47' },
  { name: 'Polandia', id: 'pl', code: '48' },
  { name: 'Jerman', id: 'de', code: '49' },
  { name: 'Peru', id: 'pe', code: '51' },
  { name: 'Meksiko', id: 'mx', code: '52' },
  { name: 'Kuba', id: 'cu', code: '53' },
  { name: 'Argentina', id: 'ar', code: '54' },
  { name: 'Brasil', id: 'br', code: '55' },
  { name: 'Chili', id: 'cl', code: '56' },
  { name: 'Kolombia', id: 'co', code: '57' },
  { name: 'Venezuela', id: 've', code: '58' },
  { name: 'Malaysia', id: 'my', code: '60' },
  { name: 'Australia', id: 'au', code: '61' },
  { name: 'Indonesia', id: 'id', code: '62' },
  { name: 'Filipina', id: 'ph', code: '63' },
  { name: 'Selandia Baru', id: 'nz', code: '64' },
  { name: 'Singapura', id: 'sg', code: '65' },
  { name: 'Thailand', id: 'th', code: '66' },
  { name: 'Jepang', id: 'jp', code: '81' },
  { name: 'Korea Selatan', id: 'kr', code: '82' },
  { name: 'Vietnam', id: 'vn', code: '84' },
  { name: 'Tiongkok', id: 'cn', code: '86' },
  { name: 'Turki', id: 'tr', code: '90' },
  { name: 'India', id: 'in', code: '91' },
  { name: 'Pakistan', id: 'pk', code: '92' },
  { name: 'Afghanistan', id: 'af', code: '93' },
  { name: 'Sri Lanka', id: 'lk', code: '94' },
  { name: 'Myanmar', id: 'mm', code: '95' },
  { name: 'Iran', id: 'ir', code: '98' },
  { name: 'Maroko', id: 'ma', code: '212' },
  { name: 'Aljazair', id: 'dz', code: '213' },
  { name: 'Tunisia', id: 'tn', code: '216' },
  { name: 'Libya', id: 'ly', code: '218' },
  { name: 'Gambia', id: 'gm', code: '220' },
  { name: 'Senegal', id: 'sn', code: '221' },
  { name: 'Mauritania', id: 'mr', code: '222' },
  { name: 'Mali', id: 'ml', code: '223' },
  { name: 'Niger', id: 'ne', code: '227' },
  { name: 'Nigeria', id: 'ng', code: '234' },
  { name: 'Kamerun', id: 'cm', code: '237' },
  { name: 'Angola', id: 'ao', code: '244' },
  { name: 'Seychelles', id: 'sc', code: '248' },
  { name: 'Sudan', id: 'sd', code: '249' },
  { name: 'Rwanda', id: 'rw', code: '250' },
  { name: 'Ethiopia', id: 'et', code: '251' },
  { name: 'Somalia', id: 'so', code: '252' },
  { name: 'Kenya', id: 'ke', code: '254' },
  { name: 'Tanzania', id: 'tz', code: '255' },
  { name: 'Uganda', id: 'ug', code: '256' },
  { name: 'Burundi', id: 'bi', code: '257' },
  { name: 'Mozambik', id: 'mz', code: '258' },
  { name: 'Zambia', id: 'zm', code: '260' },
  { name: 'Madagaskar', id: 'mg', code: '261' },
  { name: 'Zimbabwe', id: 'zw', code: '263' },
  { name: 'Namibia', id: 'na', code: '264' },
  { name: 'Malawi', id: 'mw', code: '265' },
  { name: 'Lesotho', id: 'ls', code: '266' },
  { name: 'Botswana', id: 'bw', code: '267' },
  { name: 'Eswatini', id: 'sz', code: '268' },
  { name: 'Komoro', id: 'km', code: '269' },
  { name: 'Eritrea', id: 'er', code: '291' },
  { name: 'Aruba', id: 'aw', code: '297' },
  { name: 'Kepulauan Faroe', id: 'fo', code: '298' },
  { name: 'Greenland', id: 'gl', code: '299' },
  { name: 'Gibraltar', id: 'gi', code: '350' },
  { name: 'Portugal', id: 'pt', code: '351' },
  { name: 'Luksemburg', id: 'lu', code: '352' },
  { name: 'Irlandia', id: 'ie', code: '353' },
  { name: 'Islandia', id: 'is', code: '354' },
  { name: 'Albania', id: 'al', code: '355' },
  { name: 'Malta', id: 'mt', code: '356' },
  { name: 'Siprus', id: 'cy', code: '357' },
  { name: 'Finlandia', id: 'fi', code: '358' },
  { name: 'Bulgaria', id: 'bg', code: '359' },
  { name: 'Lituania', id: 'lt', code: '370' },
  { name: 'Latvia', id: 'lv', code: '371' },
  { name: 'Estonia', id: 'ee', code: '372' },
  { name: 'Moldova', id: 'md', code: '373' },
  { name: 'Armenia', id: 'am', code: '374' },
  { name: 'Belarus', id: 'by', code: '375' },
  { name: 'Andorra', id: 'ad', code: '376' },
  { name: 'Monako', id: 'mc', code: '377' },
  { name: 'San Marino', id: 'sm', code: '378' },
  { name: 'Ukraina', id: 'ua', code: '380' },
  { name: 'Serbia', id: 'rs', code: '381' },
  { name: 'Montenegro', id: 'me', code: '382' },
  { name: 'Kroasia', id: 'hr', code: '385' },
  { name: 'Slovenia', id: 'si', code: '386' },
  { name: 'Bosnia dan Herzegovina', id: 'ba', code: '387' },
  { name: 'Makedonia Utara', id: 'mk', code: '389' },
  { name: 'Republik Ceko', id: 'cz', code: '420' },
  { name: 'Slovakia', id: 'sk', code: '421' },
  { name: 'Liechtenstein', id: 'li', code: '423' },
  { name: 'Timor Leste', id: 'tl', code: '670' },
  { name: 'Brunei', id: 'bn', code: '673' },
  { name: 'Nauru', id: 'nr', code: '674' },
  { name: 'Papua Nugini', id: 'pg', code: '675' },
  { name: 'Tonga', id: 'to', code: '676' },
  { name: 'Solomon Islands', id: 'sb', code: '677' },
  { name: 'Vanuatu', id: 'vu', code: '678' },
  { name: 'Fiji', id: 'fj', code: '679' },
  { name: 'Palau', id: 'pw', code: '680' },
  { name: 'Samoa', id: 'ws', code: '685' },
  { name: 'Kiribati', id: 'ki', code: '686' },
  { name: 'Tuvalu', id: 'tv', code: '688' },
  { name: 'Micronesia', id: 'fm', code: '691' },
  { name: 'Marshall Islands', id: 'mh', code: '692' },
  { name: 'Korea Utara', id: 'kp', code: '850' },
  { name: 'Hong Kong', id: 'hk', code: '852' },
  { name: 'Makau', id: 'mo', code: '853' },
  { name: 'Kamboja', id: 'kh', code: '855' },
  { name: 'Laos', id: 'la', code: '856' },
  { name: 'Bangladesh', id: 'bd', code: '880' },
  { name: 'Taiwan', id: 'tw', code: '886' },
  { name: 'Maladewa', id: 'mv', code: '960' },
  { name: 'Lebanon', id: 'lb', code: '961' },
  { name: 'Yordania', id: 'jo', code: '962' },
  { name: 'Suriah', id: 'sy', code: '963' },
  { name: 'Irak', id: 'iq', code: '964' },
  { name: 'Kuwait', id: 'kw', code: '965' },
  { name: 'Arab Saudi', id: 'sa', code: '966' },
  { name: 'Yaman', id: 'ye', code: '967' },
  { name: 'Oman', id: 'om', code: '968' },
  { name: 'Palestina', id: 'ps', code: '970' },
  { name: 'Uni Emirat Arab', id: 'ae', code: '971' },
  { name: 'Israel', id: 'il', code: '972' },
  { name: 'Bahrain', id: 'bh', code: '973' },
  { name: 'Qatar', id: 'qa', code: '974' },
  { name: 'Bhutan', id: 'bt', code: '975' },
  { name: 'Mongolia', id: 'mn', code: '976' },
  { name: 'Nepal', id: 'np', code: '977' },
  { name: 'Lainnya', id: 'lainnya-int', code: '00' },
];

export const MAX_GENERATE_COUNT = 50000;

export function cleanAndFormatNumber(rawNumber: unknown): string {
  const input = typeof rawNumber === 'string' ? rawNumber : String(rawNumber ?? '');
  const cleaned = input.replace(/[^0-9+]/g, '');
  if (!cleaned) return '';

  if (cleaned.startsWith('+')) {
    const plusDigits = cleaned.slice(1).replace(/\+/g, '');
    if (/^620+/.test(plusDigits) && plusDigits.length >= 10) {
      return `62${plusDigits.slice(2).replace(/^0+/, '')}`;
    }
    return plusDigits;
  }
  const digitsOnly = cleaned.replace(/\+/g, '');
  if (digitsOnly.startsWith('00') && digitsOnly.length > 4) {
    const intl = digitsOnly.slice(2);
    if (/^620+/.test(intl) && intl.length >= 10) {
      return `62${intl.slice(2).replace(/^0+/, '')}`;
    }
    return intl;
  }
  if (/^620+/.test(digitsOnly) && digitsOnly.length >= 10) {
    return `62${digitsOnly.slice(2).replace(/^0+/, '')}`;
  }
  if (digitsOnly.startsWith('0') && digitsOnly.length >= 8) {
    return `62${digitsOnly.slice(1)}`;
  }
  if (digitsOnly.startsWith('8') && digitsOnly.length >= 8) {
    return `62${digitsOnly}`;
  }
  return digitsOnly;
}

export function sanitizePrefixInput(value: string, allowLeadingPlus: boolean): string {
  if (!allowLeadingPlus) {
    return value.replace(/[^0-9]/g, '');
  }
  const trimmed = value.replace(/[^0-9+]/g, '');
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\+/g, '');
  return hasPlus ? `+${digits}` : digits;
}

export function generateNumberRange(
  prefix: string,
  startStr: string,
  endStr: string,
  maxCount = MAX_GENERATE_COUNT,
): { numbers: string[]; error?: string } {
  if (!startStr || !endStr) {
    return { numbers: [], error: 'Angka mulai dan sampai harus diisi.' };
  }
  if (!/^[0-9]+$/.test(startStr) || !/^[0-9]+$/.test(endStr)) {
    return { numbers: [], error: 'Rentang akhir hanya boleh berisi angka.' };
  }

  let start: bigint;
  let end: bigint;
  try {
    start = BigInt(startStr);
    end = BigInt(endStr);
  } catch {
    return { numbers: [], error: 'Format angka rentang tidak valid.' };
  }

  if (start > end) {
    return { numbers: [], error: 'Angka "Mulai Dari" harus lebih kecil atau sama dengan "Sampai Dengan".' };
  }

  const total = end - start + 1n;
  if (total > BigInt(maxCount)) {
    return {
      numbers: [],
      error: `Jumlah nomor (${total.toLocaleString('id-ID')}) melebihi batas aman ${maxCount.toLocaleString('id-ID')} per sekali generate agar browser tidak macet.`,
    };
  }

  const padLen = Math.max(startStr.length, endStr.length);
  const numbers: string[] = [];
  for (let i = start; i <= end; i += 1n) {
    numbers.push(`${prefix}${i.toString().padStart(padLen, '0')}`);
  }
  return { numbers };
}

export function getSafeExternalUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function getSafeQrSrc(url: unknown): string | null {
  if (typeof url !== 'string' || !url.trim()) return null;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(url)) {
    return url;
  }
  return getSafeExternalUrl(url);
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(objectUrl);
}

export const BUG_FIXES: BugFixItem[] = [
  {
    id: 'qr-loop',
    file: 'server.js',
    severity: 'Kritis',
    title: 'Loop tak berujung saat meminta & menghancurkan QR Code',
    problem:
      'Frontend mengirim request_new_qr setiap 7 detik dan saat event whatsapp_disconnected terjadi, sementara backend langsung menghancurkan Puppeteer dan membuat ulang browser dari nol setiap kali dipanggil. Akibatnya QR code tidak pernah sempat dipindai.',
    fix:
      'Server sekarang menyimpan cache QR terakhir (latestQrDataUrl) dan langsung mengirimnya ke klien yang baru terhubung atau lewat endpoint /get-qr. Timer 7 detik dihapus dan flag isInitializingClient selalu direset dengan aman pada event qr, ready, auth_failure, disconnected, dan blok catch.',
  },
  {
    id: 'premature-complete',
    file: 'server.js',
    severity: 'Kritis',
    title: 'Event scan_complete terkirim tepat saat pemindaian massal dimulai',
    problem:
      'Pada POST /check-whatsapp-numbers, backend langsung mengirim scan_complete sebelum startScan() berjalan. Akibatnya frontend segera menganggap pemindaian selesai, menonaktifkan tombol jeda/batal, dan menyembunyikan progress bar dalam 2 detik.',
    fix:
      'Diganti menjadi event mass_scan_started sehingga status pemindaian aktif, progress bar, serta tombol jeda/lanjutkan/batalkan bekerja sampai seluruh nomor selesai diperiksa.',
  },
  {
    id: 'cors-hardcoded',
    file: 'server.js',
    severity: 'Kritis',
    title: 'CORS & alamat backend terkunci pada IP statis 192.168.100.107',
    problem:
      'Frontend memanggil http://192.168.100.107:3000 dan Socket.IO backend hanya mengizinkan origin http://192.168.100.107 (tanpa port). Saat dibuka di localhost, port lain, atau perangkat lain, koneksi langsung ditolak.',
    fix:
      'Frontend menggunakan window.location.origin secara otomatis (dan menyediakan pengaturan URL server manual jika backend berjalan di mesin terpisah). Backend menyajikan index.html langsung dari Express dan mengonfigurasi CORS secara fleksibel dengan allowlist localhost/LAN atau environment variable ALLOWED_ORIGINS.',
  },
  {
    id: 'qr-privacy',
    file: 'server.js',
    severity: 'Tinggi',
    title: 'Token pairing QR dikirim ke layanan eksternal api.qrserver.com',
    problem:
      'Backend membentuk URL gambar QR menggunakan api.qrserver.com sehingga kode pairing sesi WhatsApp terkirim ke server pihak ketiga dan gagal jika tidak ada akses ke layanan tersebut.',
    fix:
      'Menambahkan paket qrcode di server untuk merender gambar QR secara lokal menjadi Data URL (data:image/png;base64,...) tanpa mengirim token WhatsApp keluar dari server Anda.',
  },
  {
    id: 'number-id-wa-me',
    file: 'server.js',
    severity: 'Tinggi',
    title: 'Format tautan wa.me rusak dan pengecekan ID WhatsApp kurang akurat',
    problem:
      'formattedNumberForLink masih menyimpan tanda + atau awalan 0 lokal sehingga tautan wa.me gagal dibuka. Selain itu, cleanAndFormatNumber belum menangani prefix internasional 00 dan crash bila input bukan string.',
    fix:
      'Tautan wa.me kini memakai format digit E.164 bersih tanpa tanda + atau 0. Fungsi cleanAndFormatNumber memvalidasi tipe input dan menangani awalan +, 00, 0, dan 8. Pengecekan akun memanfaatkan getNumberId() dengan fallback isRegisteredUser() agar lebih akurat pada nomor internasional.',
  },
  {
    id: 'cache-and-session',
    file: 'server.js',
    severity: 'Tinggi',
    title: 'Menghapus folder sesi saat Chromium masih aktif & kontrol scan tidak terisolasi',
    problem:
      'clear_cache menghapus .wwebjs_auth saat browser Puppeteer masih memakai file tersebut (rawan error EBUSY/korupsi sesi). Tombol Hancurkan Sesi terkunci saat klien belum ready, dan klien lain bisa menjeda/membatalkan pemindaian milik pengguna berbeda.',
    fix:
      'Aksi hapus cache hanya menghapus folder cache non-sesi (.wwebjs_cache) atau meminta penghancuran sesi aman terlebih dahulu. Pemindaian aktif sekarang terikat pada pemilik socket, membatalkan scan sebelum destroy, dan tombol Hancurkan Sesi selalu aktif saat socket terhubung.',
  },
  {
    id: 'xss-safety',
    file: 'index.html',
    severity: 'Tinggi',
    title: 'Render HTML mentah (innerHTML / insertAdjacentHTML) & crash htmlspecialchars',
    problem:
      'Pesan error server disisipkan lewat innerHTML tanpa sanitasi, tautan/gambar memakai atribut mentah, dan fungsi htmlspecialchars melempar TypeError jika menerima nilai null/undefined/angka.',
    fix:
      'Seluruh teks dirender aman sebagai textContent (React JSX / DOM text node) dan URL diverifikasi hanya menerima protokol http:, https:, atau Data URL gambar QR lokal.',
  },
  {
    id: 'generator-validation',
    file: 'index.html',
    severity: 'Sedang',
    title: 'Validasi Awalan (field1) bertentangan dengan placeholder & presisi angka',
    problem:
      'Label meminta tepat 6 karakter tetapi contoh placeholder hanya 5 karakter (+6281), tanda + bisa diketik di tengah angka, parseInt kehilangan presisi pada angka panjang (>15 digit), dan rentang besar bisa membekukan browser.',
    fix:
      'Awalan menerima 4–6 karakter dengan tanda + hanya di awal, generasi nomor memakai BigInt agar nol depan dan angka panjang tetap akurat, serta diberi batas aman 50.000 nomor per proses.',
  },
  {
    id: 'download-overwrite',
    file: 'index.html',
    severity: 'Sedang',
    title: 'Tombol Download menimpa isi textarea dengan pesan error',
    problem:
      'Saat area output kosong lalu tombol Download diklik, kode mengisi outputArea.value dengan pesan error. Jika diklik ulang, pesan error itu ikut terunduh sebagai file .txt.',
    fix:
      'Pesan validasi ditampilkan di panel notifikasi terpisah dan tidak pernah mengubah isi textarea hasil. Ditambahkan pula tombol Salin & Unduh khusus untuk daftar nomor Ditemukan dan Tidak Ditemukan.',
  },
  {
    id: 'file-type-cancel',
    file: 'index.html',
    severity: 'Sedang',
    title: 'Validasi file .txt gagal di beberapa browser & hasil terhapus saat dibatalkan',
    problem:
      'Memeriksa file.type !== "text/plain" saja menolak file .txt ketika OS mengirim MIME kosong. Selain itu, saat scan dibatalkan, timer 1 detik menghapus seluruh hasil yang sudah terkumpul.',
    fix:
      'Validasi menerima file dengan MIME text/plain atau ekstensi .txt. Membatalkan pemindaian kini mempertahankan seluruh hasil yang sudah ditemukan agar tetap bisa disalin atau diunduh.',
  },
  {
    id: 'socketio-mismatch',
    file: 'package.json',
    severity: 'Sedang',
    title: 'Ketidakcocokan versi Socket.IO client (4.0.0 CDN) dengan server (4.8.1)',
    problem:
      'index.html memuat Socket.IO 4.0.0 dari CDN sedangkan server menggunakan 4.8.1, serta CSS .message-box/.success-box/.error-box belum memiliki warna latar/teks sehingga pesan sulit dibaca.',
    fix:
      'Standalone index.html memuat /socket.io/socket.io.js langsung dari server (selalu cocok 100%) dan aplikasi React menggunakan socket.io-client ^4.8.1 yang terpasang. Seluruh kotak pesan memiliki kontras warna yang jelas.',
  },
];
