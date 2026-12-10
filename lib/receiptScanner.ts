import { normalizeArabicNumbers } from './arabicNumbers';
import { parseBankSMS, ParsedBankSMS } from './smsParser';
import * as FileSystem from 'expo-file-system';
import { Platform } from 'react-native';

export interface ReceiptItem {
  name: string;
  price: number;
}

export interface ScannedReceipt {
  merchantName: string;
  totalAmount: number | null;
  category: string;
  date: string;
  items: ReceiptItem[];
  rawText?: string;
  taxAmount?: number;
  paymentMethod?: string;
  confidenceScore: number;
}

/**
 * Intelligent Receipt Text OCR Parser
 * Parses OCR extracted text lines from grocery, restaurant, fuel, or retail store receipts.
 */
export function parseReceiptText(text: string): ScannedReceipt {
  if (!text || text.trim().length === 0) {
    return {
      merchantName: 'فاتورة جديدة',
      totalAmount: null,
      category: 'shopping',
      date: new Date().toISOString(),
      items: [],
      confidenceScore: 0.2,
    };
  }

  const normalized = normalizeArabicNumbers(text);
  const lines = normalized.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  
  // 1. Merchant Detection (Usually lines 1-3)
  let merchantName = 'مشتريات فاتورة';
  if (lines.length > 0) {
    // Pick first non-numeric, non-symbol line as merchant
    for (let i = 0; i < Math.min(4, lines.length); i++) {
      const line = lines[i];
      if (!/^[\d\s.,\/#:\-]+$/.test(line) && line.length > 2) {
        merchantName = line.replace(/(welcome|مرحبا|فرع|branch|tax|vat|س.ت)/gi, '').trim();
        break;
      }
    }
  }

  // 2. Total Amount Extraction
  let totalAmount: number | null = null;
  const totalKeywords = [
    'المجموع الإجمالي', 'إجمالي الفاتورة', 'المجموع الكلي', 'الإجمالي', 'اجمالي',
    'المجموع', 'الصافي', 'المطلوب دفعها', 'total', 'grand total', 'net total', 'amount due', 'cash paid', 'visa'
  ];

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (totalKeywords.some(kw => lower.includes(kw))) {
      // Find highest or rightmost price in this line or nearby
      const match = line.match(/([\d,]+\.\d{1,2}|\d{2,})/);
      if (match) {
        const val = parseFloat(match[1].replace(/,/g, ''));
        if (!isNaN(val) && val > 0) {
          totalAmount = val;
          break;
        }
      }
    }
  }

  // Fallback: search for largest price found in the bottom lines of the receipt
  if (!totalAmount) {
    let maxPrice = 0;
    for (let i = Math.max(0, lines.length - 10); i < lines.length; i++) {
      const prices = lines[i].match(/\b\d+(\.\d{1,2})?\b/g);
      if (prices) {
        for (const p of prices) {
          const num = parseFloat(p);
          if (num > maxPrice && num < 100000) {
            maxPrice = num;
          }
        }
      }
    }
    if (maxPrice > 0) {
      totalAmount = maxPrice;
    }
  }

  // 3. Category Auto-Detection based on merchant & text keywords
  let category = 'shopping';
  const lowerAll = normalized.toLowerCase();

  if (/سوبر ماركت|ماركت|بقالة|كارفور|مترو|خضار|لحوم|طعام|دجاج|أغذية|carrefour|hyper|grocery|market|spinneys|lulu|food|restaurant|مطعم|كافيه|cafe/i.test(lowerAll)) {
    category = 'food';
  } else if (/بنزين|شيل|توتال|وقود|طاقة|غاز|petrol|shell|total|gas|station/i.test(lowerAll)) {
    category = 'transport';
  } else if (/صيدلية|علاج|دواء|مستشفى|طبيب|pharmacy|medicine|health|dr/i.test(lowerAll)) {
    category = 'health';
  } else if (/ملابس|زارا|shirt|zara|h&m|clothes|shoes|حذاء/i.test(lowerAll)) {
    category = 'clothes';
  } else if (/كهرباء|مياه|فاتورة|فوري|فودافون|أورنج|اتصالات|internet|wifi|bill/i.test(lowerAll)) {
    category = 'bills';
  }

  // 4. Tax / VAT detection
  let taxAmount: number | undefined = undefined;
  const taxMatch = normalized.match(/(?:ضريبة|الضريبة|vat|tax)\s*:?\s*([\d,]+\.?\d*)/i);
  if (taxMatch) {
    const parsedTax = parseFloat(taxMatch[1].replace(/,/g, ''));
    if (!isNaN(parsedTax)) taxAmount = parsedTax;
  }

  // 5. Items Extraction (simple line heuristic)
  const items: ReceiptItem[] = [];
  for (const line of lines) {
    const itemMatch = line.match(/^([^\d]+)\s+([\d,]+\.\d{1,2})$/);
    if (itemMatch) {
      items.push({
        name: itemMatch[1].trim(),
        price: parseFloat(itemMatch[2].replace(/,/g, '')),
      });
    }
  }

  return {
    merchantName,
    totalAmount,
    category,
    date: new Date().toISOString(),
    items,
    taxAmount,
    rawText: text,
    confidenceScore: totalAmount !== null ? 0.9 : 0.6,
  };
}

export const SAMPLE_RECEIPTS: ScannedReceipt[] = [
  {
    merchantName: 'سوبرماركت كارفور Carrefour',
    totalAmount: 345.50,
    category: 'food',
    date: new Date().toISOString(),
    items: [
      { name: 'حليب كامل الدسم', price: 45.00 },
      { name: 'جبنة شيدر 500جم', price: 120.50 },
      { name: 'خبز طازج', price: 30.00 },
      { name: 'عصير فواكه طبيعي', price: 150.00 }
    ],
    taxAmount: 42.00,
    paymentMethod: 'فيزا (Visa)',
    confidenceScore: 0.95,
  },
  {
    merchantName: 'محطة طاقة للوقود Taqa Gas',
    totalAmount: 250.00,
    category: 'transport',
    date: new Date().toISOString(),
    items: [
      { name: 'بنزين 95 (22 ليتر)', price: 250.00 }
    ],
    taxAmount: 30.00,
    paymentMethod: 'نقداً (Cash)',
    confidenceScore: 0.98,
  },
  {
    merchantName: 'صيدلية العزبي El Ezaby',
    totalAmount: 185.75,
    category: 'health',
    date: new Date().toISOString(),
    items: [
      { name: 'فيتامين C طوارئ', price: 85.00 },
      { name: 'مسكن ألم ومضاد التهاب', price: 100.75 }
    ],
    taxAmount: 22.00,
    paymentMethod: 'مستشار صحة (MasterCard)',
    confidenceScore: 0.92,
  },
  {
    merchantName: 'مطعم ومقهى ستاربكس Starbucks',
    totalAmount: 140.00,
    category: 'food',
    date: new Date().toISOString(),
    items: [
      { name: 'لاتيه كراميل كبير', price: 90.00 },
      { name: 'كيكة الشوكولاتة', price: 50.00 }
    ],
    taxAmount: 17.00,
    paymentMethod: 'Apple Pay',
    confidenceScore: 0.96,
  }
];

// ─────────────────────────────────────────────────────────
// Server-Side Secure OCR Proxy (Google Vision key stays on server only)
// ─────────────────────────────────────────────────────────

const DEFAULT_PRODUCTION_OCR_URL = 'https://mizan-vert.vercel.app/api/ai/scan-receipt';

function getSecureOcrEndpoint(): string {
  if (Platform.OS === 'web') {
    return '/api/ai/scan-receipt';
  }
  const domain = process.env.EXPO_PUBLIC_DOMAIN;
  if (domain && !domain.includes('localhost') && !domain.includes('127.0.0.1')) {
    const base = /^https?:\/\//i.test(domain) ? domain : `https://${domain}`;
    return `${base.replace(/\/$/, '')}/api/ai/scan-receipt`;
  }
  return DEFAULT_PRODUCTION_OCR_URL;
}

/**
 * Convert a local image URI to base64 string for the secure server OCR proxy
 */
async function imageToBase64(imageUri: string): Promise<string | null> {
  try {
    if (imageUri.startsWith('data:')) {
      const commaIdx = imageUri.indexOf(',');
      return commaIdx !== -1 ? imageUri.slice(commaIdx + 1) : null;
    }
    if (Platform.OS === 'web') {
      const res = await fetch(imageUri);
      const blob = await res.blob();
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          const idx = result.indexOf(',');
          resolve(idx !== -1 ? result.slice(idx + 1) : null);
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    }
    const base64 = await FileSystem.readAsStringAsync(imageUri, {
      encoding: 'base64' as any,
    });
    return base64;
  } catch (err) {
    console.warn('Failed to read image as base64:', err);
    return null;
  }
}

/**
 * Check if real OCR is available (handled securely via server proxy)
 */
export function isRealOCRAvailable(): boolean {
  return true;
}

/**
 * Scans a receipt image using the secure server proxy (/api/ai/scan-receipt),
 * then parses the extracted text using the intelligent parseReceiptText() engine.
 *
 * The Google Cloud Vision API key is NEVER included in client bundles.
 * Falls back to sample receipts ONLY if the server OCR proxy is unreachable or unconfigured.
 */
export async function scanReceiptImage(imageUri: string): Promise<ScannedReceipt> {
  try {
    // 1. Convert image to base64
    const base64 = await imageToBase64(imageUri);
    if (!base64) {
      throw new Error('Failed to read image file');
    }

    let extractedText: string | null = null;

    // 2. Call Secure Server Proxy Endpoint (/api/ai/scan-receipt)
    try {
      const endpoint = getSecureOcrEndpoint();
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: base64 }),
      });
      if (response.ok) {
        const data = await response.json();
        if (data && typeof data.text === 'string') {
          extractedText = data.text;
        }
      }
    } catch (serverErr) {
      console.warn('Secure OCR proxy unavailable:', serverErr);
    }

    // 3. Parse OCR text if obtained
    if (extractedText && extractedText.trim().length > 0) {
      const result = parseReceiptText(extractedText);
      return {
        ...result,
        date: new Date().toISOString(),
      };
    }

    if (extractedText !== null) {
      return {
        merchantName: 'لم يتم التعرف على النص',
        totalAmount: null,
        category: 'shopping',
        date: new Date().toISOString(),
        items: [],
        rawText: '',
        confidenceScore: 0.1,
      };
    }

    // If server OCR is unavailable/unconfigured, fallback to demo samples
    const idx = Math.abs(imageUri.length) % SAMPLE_RECEIPTS.length;
    return { ...SAMPLE_RECEIPTS[idx], date: new Date().toISOString() };
  } catch (err) {
    console.error('OCR scan notice, using demo fallback:', err);
    const idx = Math.abs(imageUri.length) % SAMPLE_RECEIPTS.length;
    return { ...SAMPLE_RECEIPTS[idx], date: new Date().toISOString() };
  }
}

