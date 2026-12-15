import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { Transaction, Wallet } from './storage';
import { Language } from './i18n';
import { Category, formatCurrency } from './categories';
import {
  computeFinancialReportData,
  FinancialReportData,
  resolveReportCategoryName,
} from './financialReportAnalytics';

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildReportMeta(language: Language) {
  const isAr = language === 'ar';
  const reportId = `MZN-${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}${String(new Date().getDate()).padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;
  const exportDateStr = new Date().toLocaleDateString(isAr ? 'ar-EG' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  return { reportId, exportDateStr };
}

/**
 * Shared delivery helper:
 * - Native (Android / iOS): Generates PDF file & opens native OS Share Sheet (WhatsApp, Email, Drive, Files...)
 * - Web: Opens clean printable preview with floating Print/Save PDF + Web Share buttons (hidden in print output)
 */
async function deliverPdfHtml(htmlContent: string, dialogTitle: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      const printWin = window.open('', '_blank');
      if (printWin) {
        printWin.document.open();
        printWin.document.write(htmlContent);
        printWin.document.close();
        printWin.focus();
        return;
      }
    } catch (e) {
      console.warn('Web popup blocked, falling back to printAsync', e);
    }
    await Print.printAsync({ html: htmlContent });
    return;
  }

  try {
    const { uri } = await Print.printToFileAsync({ html: htmlContent });
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, {
        mimeType: 'application/pdf',
        dialogTitle,
        UTI: 'com.adobe.pdf',
      });
    } else {
      await Print.printAsync({ uri });
    }
  } catch (error) {
    console.error('PDF export error:', error);
    throw error;
  }
}

/**
 * Floating Web Action Bar (Back to App + Share Real PDF File + Save/Print PDF)
 * Hidden automatically in @media print and during html2pdf capture.
 */
function buildWebActionBarHtml(title: string, fileSlug: string, isAr: boolean): string {
  const safeTitle = escapeHtml(title);
  const safeFilename = `${fileSlug}-${new Date().toISOString().slice(0, 10)}.pdf`;
  return `
    <div class="web-action-bar no-print" id="mizan-action-bar">
      <button class="web-btn web-btn-back" onclick="handleBackToApp()">
        ${isAr ? '← رجوع' : '← Back'}
      </button>
      <div class="web-bar-title">${safeTitle}</div>
      <div class="web-bar-actions">
        <button class="web-btn web-btn-share" id="sharePdfBtn" onclick="handleSharePdfFile()">
          📤 ${isAr ? 'مشاركة PDF' : 'Share PDF'}
        </button>
        <button class="web-btn web-btn-print" onclick="window.print()">
          🖨️ ${isAr ? 'طباعة / حفظ' : 'Print / Save'}
        </button>
      </div>
    </div>
    <script>
      function handleBackToApp() {
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.focus();
          }
        } catch (e) {}
        window.close();
        setTimeout(function() {
          if (window.history.length > 1) {
            window.history.back();
          } else {
            window.location.href = '/';
          }
        }, 180);
      }

      function loadHtml2Pdf() {
        return new Promise(function(resolve, reject) {
          if (window.html2pdf) return resolve(window.html2pdf);
          var s = document.createElement('script');
          s.src = 'https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js';
          s.onload = function() { resolve(window.html2pdf); };
          s.onerror = function() { reject(new Error('CDN load failed')); };
          document.head.appendChild(s);
        });
      }

      async function handleSharePdfFile() {
        var btn = document.getElementById('sharePdfBtn');
        var origText = btn ? btn.innerHTML : '';
        var bar = document.getElementById('mizan-action-bar');
        var content = document.getElementById('mizan-report-root');
        if (!content) { window.print(); return; }

        try {
          if (btn) {
            btn.disabled = true;
            btn.innerHTML = '⏳ ${isAr ? 'جاري تجهيز PDF...' : 'Generating PDF...'}';
          }
          var html2pdf = await loadHtml2Pdf();
          if (bar) bar.style.display = 'none';
          document.body.classList.add('pdf-capture-mode');

          var opt = {
            margin: [6, 6, 6, 6],
            filename: ${JSON.stringify(safeFilename)},
            image: { type: 'jpeg', quality: 0.96 },
            html2canvas: { scale: 2, useCORS: true, windowWidth: 740, scrollX: 0, scrollY: 0 },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
            pagebreak: { mode: ['css', 'legacy'] }
          };

          var pdfBlob = await html2pdf().set(opt).from(content).outputPdf('blob');
          document.body.classList.remove('pdf-capture-mode');
          if (bar) bar.style.display = 'flex';

          var pdfFile = new File([pdfBlob], ${JSON.stringify(safeFilename)}, { type: 'application/pdf' });

          if (navigator.canShare && navigator.canShare({ files: [pdfFile] })) {
            await navigator.share({
              files: [pdfFile],
              title: ${JSON.stringify(title)},
            });
          } else {
            var url = URL.createObjectURL(pdfBlob);
            var a = document.createElement('a');
            a.href = url;
            a.download = ${JSON.stringify(safeFilename)};
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(function() { URL.revokeObjectURL(url); }, 3000);
          }
        } catch (err) {
          document.body.classList.remove('pdf-capture-mode');
          if (bar) bar.style.display = 'flex';
          window.print();
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.innerHTML = origText;
          }
        }
      }
    </script>
  `;
}

/**
 * SVG 1: Circular Health Score Gauge Ring
 */
function buildHealthGaugeSvg(score: number, color: string): string {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const r = 28;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;
  return `
    <svg width="70" height="70" viewBox="0 0 70 70" style="display:block;flex-shrink:0;">
      <circle cx="35" cy="35" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="7" />
      <circle cx="35" cy="35" r="${r}" fill="none" stroke="${color}" stroke-width="7"
        stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
        transform="rotate(-90 35 35)" />
      <text x="35" y="39" text-anchor="middle" font-size="14" font-weight="800" fill="#0F172A">${clamped}</text>
    </svg>
  `;
}

/**
 * SVG 2: Grouped Bar Chart — Monthly Income vs Operational Expense
 */
function buildIncomeExpenseBarChartSvg(data: FinancialReportData, isAr: boolean): string {
  const chrono = [...data.months].reverse().slice(-8);
  if (chrono.length === 0) {
    return `<div style="text-align:center;padding:30px;color:#94A3B8;">${isAr ? 'لا توجد بيانات شهرية للرسم البياني' : 'No monthly data available'}</div>`;
  }

  const W = 680;
  const H = 220;
  const padL = 54;
  const padR = 20;
  const padT = 22;
  const padB = 42;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxVal = Math.max(...chrono.map((m) => Math.max(m.income, m.expense)), 10);

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const y = padT + plotH - ratio * plotH;
    const val = Math.round(maxVal * ratio);
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-dasharray="3,3" stroke-width="1" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">${val.toLocaleString()}</text>
    `;
  }).join('');

  const slotW = plotW / chrono.length;
  const barW = Math.min(22, Math.max(10, (slotW - 18) / 2));

  const bars = chrono.map((m, idx) => {
    const cx = padL + idx * slotW + slotW / 2;
    const incH = Math.max(2, (m.income / maxVal) * plotH);
    const expH = Math.max(2, (m.expense / maxVal) * plotH);
    const incY = padT + plotH - incH;
    const expY = padT + plotH - expH;
    const shortLabel = m.monthName.split(' ')[0].slice(0, 6);

    return `
      <rect x="${(cx - barW - 2).toFixed(1)}" y="${incY.toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" rx="4" fill="#10B981" />
      <rect x="${(cx + 2).toFixed(1)}" y="${expY.toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" rx="4" fill="#EF4444" />
      <text x="${cx.toFixed(1)}" y="${H - 16}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155">${escapeHtml(shortLabel)}</text>
    `;
  }).join('');

  return `
    <svg width="100%" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible;">
      ${gridLines}
      ${bars}
    </svg>
  `;
}

/**
 * SVG 3: Net Surplus / Deficit Trend Line & Area Chart
 */
function buildNetTrendChartSvg(data: FinancialReportData, isAr: boolean): string {
  const chrono = [...data.months].reverse().slice(-8);
  if (chrono.length === 0) {
    return `<div style="text-align:center;padding:24px;color:#94A3B8;">${isAr ? 'لا توجد بيانات' : 'No data'}</div>`;
  }

  const W = 680;
  const H = 152;
  const padL = 56;
  const padR = 24;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = chrono.map((m) => m.net);
  const maxAbs = Math.max(...vals.map((v) => Math.abs(v)), 10);
  const minV = -maxAbs;
  const maxV = maxAbs;
  const zeroY = padT + (maxV / (maxV - minV)) * plotH;

  const points = chrono.map((m, i) => {
    const x = chrono.length === 1 ? padL + plotW / 2 : padL + (i / (chrono.length - 1)) * plotW;
    const y = padT + ((maxV - m.net) / (maxV - minV)) * plotH;
    return { x, y, net: m.net, label: m.monthName.split(' ')[0].slice(0, 6) };
  });

  const polylinePts = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const dots = points.map((p) => {
    const dotColor = p.net >= 0 ? '#10B981' : '#EF4444';
    const valStr = `${p.net >= 0 ? '+' : ''}${Math.round(p.net)}`;
    const labelY = p.net >= 0 ? p.y - 10 : p.y + 16;
    return `
      <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="5" fill="${dotColor}" stroke="#FFFFFF" stroke-width="2" />
      <text x="${p.x.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${dotColor}">${valStr}</text>
      <text x="${p.x.toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10" fill="#475569">${escapeHtml(p.label)}</text>
    `;
  }).join('');

  return `
    <svg width="100%" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible;">
      <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="#94A3B8" stroke-dasharray="4,4" stroke-width="1.2" />
      <text x="${padL - 8}" y="${(zeroY + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">0</text>
      <text x="${padL - 8}" y="${padT + 4}" text-anchor="end" font-size="9.5" fill="#10B981">+${Math.round(maxAbs)}</text>
      <text x="${padL - 8}" y="${padT + plotH}" text-anchor="end" font-size="9.5" fill="#EF4444">-${Math.round(maxAbs)}</text>
      ${points.length > 1 ? `<polyline fill="none" stroke="#0D7C66" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${polylinePts}" />` : ''}
      ${dots}
    </svg>
  `;
}

/**
 * SVG 4: Category Spending Donut Chart (Top 6 + Other)
 */
function buildCategoryDonutSvg(
  data: FinancialReportData,
  language: Language,
  isAr: boolean
): { svg: string; legendHtml: string } {
  const palette = ['#0D7C66', '#3B82F6', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#64748B'];
  const top6 = data.categories.slice(0, 6);
  const rest = data.categories.slice(6);
  const restTotal = rest.reduce((s, c) => s + c.amount, 0);
  const restPct = rest.reduce((s, c) => s + c.percentage, 0);

  const slices = top6.map((c, idx) => ({
    name: c.name,
    amount: c.amount,
    pct: c.percentage,
    color: c.color || palette[idx % palette.length],
  }));
  if (restTotal > 0) {
    slices.push({
      name: isAr ? 'فئات أخرى' : 'Other Categories',
      amount: restTotal,
      pct: Math.round(restPct * 10) / 10,
      color: '#94A3B8',
    });
  }

  const r = 62;
  const cx = 90;
  const cy = 90;
  const circumference = 2 * Math.PI * r;
  let cumulative = 0;

  const totalAmt = slices.reduce((s, x) => s + x.amount, 0) || 1;
  const rings = slices.map((s) => {
    const frac = s.amount / totalAmt;
    const dash = frac * circumference;
    const gap = circumference - dash;
    const rotate = cumulative * 360 - 90;
    cumulative += frac;
    return `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="24"
        stroke-dasharray="${dash.toFixed(2)} ${gap.toFixed(2)}"
        transform="rotate(${rotate.toFixed(2)} ${cx} ${cy})" />
    `;
  }).join('');

  const svg = `
    <svg width="180" height="180" viewBox="0 0 180 180" style="display:block;flex-shrink:0;">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#F1F5F9" stroke-width="24" />
      ${rings}
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748B">${isAr ? 'مصاريف الفئات' : 'Category Spend'}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="13" font-weight="800" fill="#0F172A">${formatCurrency(data.pureExpense, language)}</text>
      <text x="${cx}" y="${cy + 27}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#0D7C66">${escapeHtml(data.currency)}</text>
    </svg>
  `;

  const legendHtml = slices.map((s) => `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 10px;border-radius:8px;background:#F8FAFC;border:1px solid #E2E8F0;gap:10px;">
      <div style="display:flex;align-items:center;gap:8px;min-width:0;">
        <span style="width:10px;height:10px;border-radius:50%;background:${s.color};flex-shrink:0;"></span>
        <span style="font-size:12px;font-weight:600;color:#1E293B;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(s.name)}</span>
      </div>
      <div style="font-size:12px;font-weight:700;color:#0F172A;white-space:nowrap;">
        ${formatCurrency(s.amount, language)} ${escapeHtml(data.currency)} <span style="color:#64748B;font-weight:600;">(${s.pct}%)</span>
      </div>
    </div>
  `).join('');

  return { svg, legendHtml };
}

const SHARED_BASE_CSS = `
  @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Cairo', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    background: #F8FAFC;
    color: #0F172A;
    line-height: 1.55;
    padding: 0;
  }
  .web-action-bar {
    position: sticky;
    top: 0;
    z-index: 999;
    background: #0F172A;
    color: #FFFFFF;
    padding: 10px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.2);
    flex-wrap: wrap;
  }
  .web-bar-title { font-weight: 700; font-size: 13px; flex: 1; min-width: 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .web-bar-actions { display: flex; gap: 8px; flex-shrink: 0; }
  .web-btn {
    border: none;
    border-radius: 10px;
    padding: 8px 12px;
    font-family: inherit;
    font-weight: 700;
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .web-btn:disabled { opacity: 0.65; cursor: wait; }
  .web-btn-back { background: #1E293B; color: #E2E8F0; border: 1px solid #334155; }
  .web-btn-print { background: #10B981; color: #FFFFFF; }
  .web-btn-share { background: #3B82F6; color: #FFFFFF; }
  .table-scroll { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .donut-wrap { display: flex; align-items: center; gap: 22px; margin-bottom: 18px; }
  .pdf-capture-mode { background: #FFFFFF !important; }
  .pdf-capture-mode #mizan-report-root { width: 720px !important; max-width: 720px !important; margin: 0 !important; }
  .pdf-capture-mode .report-page,
  .pdf-capture-mode .register-container { width: 720px !important; max-width: 720px !important; margin: 0 !important; box-shadow: none !important; border: none !important; padding: 10px 12px !important; }
  .pdf-capture-mode .section-box { padding: 12px 14px !important; margin-bottom: 12px !important; }
  .pdf-capture-mode .section-sub { margin-bottom: 10px !important; }
  .pdf-capture-mode .data-table th,
  .pdf-capture-mode .data-table td { padding: 6px 6px !important; font-size: 11px !important; }
  .pdf-capture-mode .page-footer { margin-top: 10px !important; padding-top: 8px !important; }
  .pdf-capture-mode .cat-item { padding: 7px 10px !important; }
  .pdf-capture-mode .donut-wrap { margin-bottom: 12px !important; }
  .pdf-capture-mode .meta-grid,
  .pdf-capture-mode .kpi-grid { grid-template-columns: repeat(4, 1fr) !important; }
  .pdf-capture-mode .insights-grid,
  .pdf-capture-mode .cat-grid { grid-template-columns: repeat(2, 1fr) !important; }
  .pdf-capture-mode .pace-grid,
  .pdf-capture-mode .assets-grid { grid-template-columns: repeat(3, 1fr) !important; }
  .pdf-capture-mode .donut-wrap { flex-direction: row !important; }
  .report-page {
    max-width: 820px;
    margin: 20px auto;
    background: #FFFFFF;
    border-radius: 20px;
    padding: 28px 30px;
    box-shadow: 0 6px 24px rgba(15, 23, 42, 0.06);
    border: 1px solid #E2E8F0;
  }
  .report-page + .report-page {
    page-break-before: always;
    break-before: page;
  }
  .hero-header {
    background: linear-gradient(135deg, #062822 0%, #0D3B32 55%, #0F172A 100%);
    color: #FFFFFF;
    border-radius: 18px;
    padding: 24px 26px;
    margin-bottom: 22px;
  }
  .hero-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 18px; }
  .hero-title { font-size: 22px; font-weight: 800; letter-spacing: -0.3px; }
  .hero-sub { font-size: 12.5px; color: #A7F3D0; margin-top: 3px; }
  .hero-badge {
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 11.5px;
    font-weight: 700;
    background: rgba(16, 185, 129, 0.18);
    border: 1px solid rgba(16, 185, 129, 0.45);
    color: #A7F3D0;
    white-space: nowrap;
  }
  .meta-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }
  .meta-box {
    background: rgba(255,255,255,0.08);
    border: 1px solid rgba(255,255,255,0.14);
    border-radius: 12px;
    padding: 10px 12px;
  }
  .meta-label { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.4px; color: #94A3B8; font-weight: 700; }
  .meta-val { font-size: 13px; font-weight: 700; color: #FFFFFF; margin-top: 2px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 22px; }
  .kpi-card {
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 16px;
    padding: 14px 16px;
  }
  .kpi-label { font-size: 11px; color: #64748B; font-weight: 700; }
  .kpi-val { font-size: 19px; font-weight: 800; margin-top: 6px; }
  .kpi-sub { font-size: 11px; color: #64748B; margin-top: 4px; }
  .section-box {
    background: #FFFFFF;
    border: 1px solid #E2E8F0;
    border-radius: 16px;
    padding: 18px 20px;
    margin-bottom: 18px;
  }
  .section-title { font-size: 16px; font-weight: 800; color: #0F172A; margin-bottom: 4px; }
  .section-sub { font-size: 12px; color: #64748B; margin-bottom: 14px; }
  .legend-row { display: flex; gap: 18px; align-items: center; margin-bottom: 10px; font-size: 11.5px; font-weight: 700; color: #334155; }
  .legend-dot { width: 10px; height: 10px; border-radius: 3px; display: inline-block; margin-inline-end: 6px; }
  .insights-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
  .insight-card {
    display: flex;
    gap: 12px;
    padding: 14px 16px;
    border-radius: 14px;
    border: 1px solid #E2E8F0;
    border-inline-start-width: 4px;
    break-inside: avoid;
  }
  .insight-icon { font-size: 20px; line-height: 1.2; }
  .insight-title { font-size: 13px; font-weight: 800; color: #0F172A; margin-bottom: 4px; }
  .insight-text { font-size: 12px; color: #475569; line-height: 1.5; }
  .pace-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 14px; }
  .pace-card { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 14px; padding: 14px; }
  .data-table { width: 100%; border-collapse: collapse; font-size: 12px; }
  .data-table thead { display: table-header-group; }
  .data-table th {
    background: #F1F5F9;
    color: #334155;
    font-weight: 800;
    padding: 10px 8px;
    text-align: start;
    border-bottom: 2px solid #CBD5E1;
    font-size: 11px;
  }
  .data-table td {
    padding: 9px 8px;
    border-bottom: 1px solid #E2E8F0;
    vertical-align: middle;
  }
  .data-table tr { break-inside: avoid; page-break-inside: avoid; }
  .badge {
    display: inline-block;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    white-space: nowrap;
  }
  .badge-pos { background: #DCFCE7; color: #15803D; }
  .badge-neg { background: #FEE2E2; color: #B91C1C; }
  .badge-neu { background: #F1F5F9; color: #475569; }
  .badge-info { background: #E0E7FF; color: #4338CA; }
  .text-pos { color: #059669; font-weight: 700; }
  .text-neg { color: #DC2626; font-weight: 700; }
  .cat-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .cat-item {
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 10px 12px;
    break-inside: avoid;
  }
  .cat-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 12px; }
  .cat-bar-track { height: 6px; background: #E2E8F0; border-radius: 4px; overflow: hidden; }
  .cat-bar-fill { height: 100%; border-radius: 4px; }
  .assets-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .asset-box { background: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 14px; padding: 14px; }
  .page-footer {
    margin-top: 16px;
    padding-top: 12px;
    border-top: 1px solid #E2E8F0;
    display: flex;
    justify-content: space-between;
    font-size: 10.5px;
    color: #94A3B8;
  }
  @media screen and (max-width: 680px) {
    body:not(.pdf-capture-mode) .report-page,
    body:not(.pdf-capture-mode) .register-container {
      margin: 10px;
      padding: 16px 14px;
      border-radius: 16px;
    }
    body:not(.pdf-capture-mode) .hero-header { padding: 16px; }
    body:not(.pdf-capture-mode) .hero-top { flex-direction: column; gap: 10px; }
    body:not(.pdf-capture-mode) .hero-title { font-size: 18px; }
    body:not(.pdf-capture-mode) .meta-grid,
    body:not(.pdf-capture-mode) .kpi-grid { grid-template-columns: repeat(2, 1fr); gap: 8px; }
    body:not(.pdf-capture-mode) .insights-grid,
    body:not(.pdf-capture-mode) .pace-grid,
    body:not(.pdf-capture-mode) .cat-grid,
    body:not(.pdf-capture-mode) .assets-grid { grid-template-columns: 1fr; }
    body:not(.pdf-capture-mode) .donut-wrap { flex-direction: column; align-items: stretch; }
    body:not(.pdf-capture-mode) .donut-wrap svg { margin: 0 auto; }
    body:not(.pdf-capture-mode) .data-table { min-width: 580px; }
    body:not(.pdf-capture-mode) .web-bar-title { display: none; }
  }
  @media print {
    @page { size: A4; margin: 8mm; }
    body { background: #FFFFFF; }
    .no-print { display: none !important; }
    .report-page {
      margin: 0;
      max-width: none;
      border: none;
      box-shadow: none;
      border-radius: 0;
      padding: 8px 12px;
    }
    .section-box { padding: 12px 14px; margin-bottom: 12px; }
    .section-sub { margin-bottom: 10px; }
    .data-table th, .data-table td { padding: 6px 6px; font-size: 11px; }
    .page-footer { margin-top: 10px; padding-top: 8px; }
    .cat-item { padding: 7px 10px; }
    .donut-wrap { margin-bottom: 12px; }
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  }
`;

/**
 * 1) EXECUTIVE FINANCIAL INTELLIGENCE REPORT (4 Spacious Visual Pages with SVG Charts)
 */
export async function exportExecutiveReportPDF(
  transactions: Transaction[],
  wallet: Wallet,
  language: Language,
  wallets: Wallet[] = [],
  customCategories: Category[] = []
): Promise<void> {
  const isAr = language === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const data = computeFinancialReportData(transactions, wallet, language, wallets, customCategories);
  const sym = data.currency;
  const { reportId, exportDateStr } = buildReportMeta(language);

  const reportTitle = isAr
    ? 'التقرير المالي التحليلي الشامل'
    : 'Executive Financial Intelligence Report';

  const healthGaugeSvg = buildHealthGaugeSvg(data.diagnosis.healthScore, data.diagnosis.healthColor);
  const barChartSvg = buildIncomeExpenseBarChartSvg(data, isAr);
  const netTrendSvg = buildNetTrendChartSvg(data, isAr);
  const { svg: donutSvg, legendHtml: donutLegendHtml } = buildCategoryDonutSvg(data, language, isAr);

  const insightsHtml = data.diagnosis.insights.map((item) => {
    const styleMap = {
      positive: { border: '#10B981', bg: '#F0FDF4' },
      warning: { border: '#EF4444', bg: '#FEF2F2' },
      tip: { border: '#8B5CF6', bg: '#F5F3FF' },
      info: { border: '#3B82F6', bg: '#EFF6FF' },
    }[item.type];

    return `
      <div class="insight-card" style="border-inline-start-color:${styleMap.border};background:${styleMap.bg};">
        <div class="insight-icon">${item.icon}</div>
        <div>
          <div class="insight-title">${escapeHtml(item.title)}</div>
          <div class="insight-text">${escapeHtml(item.text)}</div>
        </div>
      </div>
    `;
  }).join('');

  const monthlyRowsHtml = data.months.length > 0
    ? data.months.map((m) => {
        const netPos = m.net >= 0;
        const rateLabel =
          m.income <= 0 && m.expense > 0
            ? (isAr ? 'عجز' : 'Deficit')
            : m.savingsRate <= -100
            ? (isAr ? 'عجز' : 'Deficit')
            : `${m.savingsRate}%`;

        let momBadge = `<span class="badge badge-neu">-</span>`;
        if (m.momExpenseChange !== null) {
          if (m.momExpenseChange > 0) momBadge = `<span class="badge badge-neg">↑ ${m.momExpenseChange}%</span>`;
          else if (m.momExpenseChange < 0) momBadge = `<span class="badge badge-pos">↓ ${Math.abs(m.momExpenseChange)}%</span>`;
          else momBadge = `<span class="badge badge-neu">0%</span>`;
        }

        const topCat = m.topCategory
          ? `${escapeHtml(m.topCategory.name)} (${formatCurrency(m.topCategory.amount, language)})`
          : '-';

        return `
          <tr>
            <td style="font-weight:700;">${escapeHtml(m.monthName)}</td>
            <td class="text-pos">+${formatCurrency(m.income, language)} ${escapeHtml(sym)}</td>
            <td class="text-neg">-${formatCurrency(m.expense, language)} ${escapeHtml(sym)}</td>
            <td class="${netPos ? 'text-pos' : 'text-neg'}">${netPos ? '+' : ''}${formatCurrency(m.net, language)} ${escapeHtml(sym)}</td>
            <td><span class="badge ${netPos ? 'badge-pos' : 'badge-neg'}">${rateLabel}</span></td>
            <td>${topCat}</td>
            <td>${momBadge}</td>
            <td style="text-align:center;color:#64748B;">${m.txCount}</td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="8" style="text-align:center;padding:24px;color:#94A3B8;">${isAr ? 'لا توجد بيانات شهرية' : 'No monthly data'}</td></tr>`;

  const categoryCardsHtml = data.categories.slice(0, 14).map((c) => `
    <div class="cat-item">
      <div class="cat-top">
        <div style="display:flex;align-items:center;gap:6px;font-weight:700;color:#0F172A;">
          <span style="width:9px;height:9px;border-radius:50%;background:${c.color};display:inline-block;"></span>
          <span>${escapeHtml(c.name)}</span>
          <span style="font-weight:400;color:#64748B;font-size:10.5px;">(${c.count})</span>
        </div>
        <div style="font-weight:800;color:#0F172A;white-space:nowrap;">
          ${formatCurrency(c.amount, language)} ${escapeHtml(sym)} <span style="color:#64748B;font-weight:600;">${c.percentage}%</span>
        </div>
      </div>
      <div class="cat-bar-track">
        <div class="cat-bar-fill" style="width:${Math.min(100, Math.max(3, c.percentage))}%;background:${c.color};"></div>
      </div>
    </div>
  `).join('');

  const shareSummary = isAr
    ? `${reportTitle} - ${data.walletName} (${data.startDateStr} - ${data.endDateStr}) | الدخل: ${formatCurrency(data.totalIncome, language)} ${sym} | المصروف: ${formatCurrency(data.totalExpense, language)} ${sym}`
    : `${reportTitle} - ${data.walletName} (${data.startDateStr} - ${data.endDateStr}) | Income: ${formatCurrency(data.totalIncome, language)} ${sym} | Expense: ${formatCurrency(data.totalExpense, language)} ${sym}`;

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="${isAr ? 'ar' : 'en'}" dir="${dir}">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>${escapeHtml(reportTitle)} - ${escapeHtml(data.walletName)}</title>
      <style>${SHARED_BASE_CSS}</style>
    </head>
    <body>
      ${Platform.OS === 'web' ? buildWebActionBarHtml(reportTitle, 'Mizan-Executive-Report', isAr) : ''}
      <div id="mizan-report-root">

      <!-- ================= PAGE 1: EXECUTIVE SUMMARY & BAR CHART ================= -->
      <div class="report-page">
        <div class="hero-header">
          <div class="hero-top">
            <div>
              <div class="hero-title">⚖️ ${escapeHtml(reportTitle)}</div>
              <div class="hero-sub">${isAr ? 'تحليل استراتيجي شامل للأداء المالي والتدفقات • تطبيق ميزان' : 'Executive Visual Financial Analytics & Insights • MIZAN App'}</div>
            </div>
            <div class="hero-badge">★ ${escapeHtml(data.diagnosis.healthStatusText)}</div>
          </div>
          <div class="meta-grid">
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'المحفظة / الحساب' : 'Wallet / Account'}</div>
              <div class="meta-val">${escapeHtml(data.walletName)}</div>
            </div>
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'رقم التقرير' : 'Report Ref ID'}</div>
              <div class="meta-val">${reportId}</div>
            </div>
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'تاريخ الإصدار' : 'Date of Issue'}</div>
              <div class="meta-val">${escapeHtml(exportDateStr)}</div>
            </div>
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'الفترة المغطاة' : 'Reporting Period'}</div>
              <div class="meta-val">${escapeHtml(data.startDateStr)} - ${escapeHtml(data.endDateStr)}</div>
            </div>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">${isAr ? 'الدخل التشغيلي' : 'Operational Inflow'}</div>
            <div class="kpi-val text-pos">+${formatCurrency(data.totalIncome, language)} ${escapeHtml(sym)}</div>
            <div class="kpi-sub">${data.incomeCount} ${isAr ? 'عملية دخل' : 'inflows'}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">${isAr ? 'المصروف التشغيلي' : 'Operational Outflow'}</div>
            <div class="kpi-val text-neg">-${formatCurrency(data.totalExpense, language)} ${escapeHtml(sym)}</div>
            <div class="kpi-sub">${data.assetsFlow.transfersOut > 0
              ? (isAr
                  ? `مصاريف ${formatCurrency(data.pureExpense, language)} + تحويلات ${formatCurrency(data.assetsFlow.transfersOut, language)}`
                  : `${formatCurrency(data.pureExpense, language)} expenses + ${formatCurrency(data.assetsFlow.transfersOut, language)} transfers`)
              : `${data.expenseCount} ${isAr ? 'عملية صرف' : 'outflows'}`}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">${isAr ? 'صافي الفائض / العجز' : 'Net Surplus / Deficit'}</div>
            <div class="kpi-val ${data.netSavings >= 0 ? 'text-pos' : 'text-neg'}">${data.netSavings >= 0 ? '+' : ''}${formatCurrency(data.netSavings, language)} ${escapeHtml(sym)}</div>
            <div class="kpi-sub">${isAr ? 'معدل الادخار:' : 'Savings Rate:'} <strong>${escapeHtml(data.savingsRateLabel)}</strong></div>
          </div>
          <div class="kpi-card" style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div>
              <div class="kpi-label">${isAr ? 'مؤشر الصحة المالية' : 'Financial Health'}</div>
              <div class="kpi-sub" style="margin-top:6px;font-weight:700;color:${data.diagnosis.healthColor};">${data.diagnosis.healthScore} / 100</div>
            </div>
            ${healthGaugeSvg}
          </div>
        </div>

        <div class="section-box">
          <div class="section-title">📊 ${isAr ? 'مقارنة الدخل مقابل المصروف شهرياً' : 'Monthly Income vs. Operational Expense'}</div>
          <div class="section-sub">${isAr ? 'مقارنة بصرية مباشرة بين التدفقات الداخلة والخارجة عبر الأشهر (باستثناء الجمعيات والديون)' : 'Visual comparison of operational inflows vs. outflows across months (excluding ROSCA & loans)'}</div>
          <div class="legend-row">
            <span><span class="legend-dot" style="background:#10B981;"></span>${isAr ? 'الدخل الوارد' : 'Income'}</span>
            <span><span class="legend-dot" style="background:#EF4444;"></span>${isAr ? 'المصروف التشغيلي' : 'Expense'}</span>
          </div>
          ${barChartSvg}
        </div>

        <div class="page-footer">
          <span>MIZAN Financial Intelligence Report • ${escapeHtml(data.walletName)}</span>
          <span>${isAr ? 'صفحة 1 من 4' : 'Page 1 of 4'}</span>
        </div>
      </div>

      <!-- ================= PAGE 2: DIAGNOSTICS, PACE & PAYMENT MIX ================= -->
      <div class="report-page">
        <div class="section-box">
          <div class="section-title">🧠 ${isAr ? 'التشخيص والتحليل المالي الذكي' : 'Smart Financial Diagnostics & Recommendations'}</div>
          <div class="section-sub">${isAr ? 'توصيات وملاحظات عملية مبنية على سلوكك المالي الفعلي' : 'Actionable strategic observations tailored from your real financial behavior'}</div>
          <div class="insights-grid">${insightsHtml}</div>
        </div>

        <div class="section-box">
          <div class="section-title">💳 ${isAr ? 'وتيرة الصرف وتوزيع طرق الدفع' : 'Spending Velocity & Payment Mix'}</div>
          <div class="section-sub">${isAr ? 'مقارنة استخدام البطاقة/البنك مقابل الكاش ومعدلات الصرف اليومية والشهرية' : 'Card/Bank vs. Cash breakdown alongside your daily and monthly spending pace'}</div>

          <div style="margin-bottom:10px;display:flex;justify-content:space-between;font-size:12px;font-weight:700;">
            <span style="color:#0D7C66;">💳 ${isAr ? 'بطاقة / بنك' : 'Card / Bank'}: ${data.paymentMix.cardPct}% (${formatCurrency(data.paymentMix.cardTotal, language)} ${escapeHtml(sym)})</span>
            <span style="color:#F59E0B;">💵 ${isAr ? 'كاش / نقدي' : 'Cash'}: ${data.paymentMix.cashPct}% (${formatCurrency(data.paymentMix.cashTotal, language)} ${escapeHtml(sym)})</span>
          </div>
          <div style="height:14px;border-radius:8px;overflow:hidden;display:flex;background:#E2E8F0;">
            <div style="width:${data.paymentMix.cardPct}%;background:#0D7C66;"></div>
            <div style="width:${data.paymentMix.cashPct}%;background:#F59E0B;"></div>
          </div>

          <div class="pace-grid">
            <div class="pace-card">
              <div class="kpi-label">${isAr ? 'متوسط الصرف اليومي' : 'Avg Daily Expense'}</div>
              <div class="kpi-val" style="font-size:16px;color:#0F172A;">${formatCurrency(data.avgDailyExpense, language)} ${escapeHtml(sym)}</div>
              <div class="kpi-sub">${data.activeDaysCount} ${isAr ? 'يوم نشط' : 'active days'}</div>
            </div>
            <div class="pace-card">
              <div class="kpi-label">${isAr ? 'متوسط المصروف الشهري' : 'Avg Monthly Expense'}</div>
              <div class="kpi-val" style="font-size:16px;color:#0F172A;">${formatCurrency(data.avgMonthlyExpense, language)} ${escapeHtml(sym)}</div>
              <div class="kpi-sub">${isAr ? 'متوسط العملية:' : 'Avg Tx:'} ${formatCurrency(data.avgTransactionAmount, language)} ${escapeHtml(sym)}</div>
            </div>
            <div class="pace-card">
              <div class="kpi-label">${isAr ? 'أكبر عملية صرف منفردة' : 'Largest Single Expense'}</div>
              <div class="kpi-val" style="font-size:16px;color:#DC2626;">${data.highestSingleExpense ? `${formatCurrency(data.highestSingleExpense.amount, language)} ${escapeHtml(sym)}` : '-'}</div>
              <div class="kpi-sub">${data.highestSingleExpense ? escapeHtml(data.highestSingleExpense.categoryName) : '-'}</div>
            </div>
          </div>
        </div>

        <div class="page-footer">
          <span>MIZAN Financial Intelligence Report • ${escapeHtml(data.walletName)}</span>
          <span>${isAr ? 'صفحة 2 من 4' : 'Page 2 of 4'}</span>
        </div>
      </div>

      <!-- ================= PAGE 3: SURPLUS TREND & MONTHLY TABLE ================= -->
      <div class="report-page">
        <div class="section-box">
          <div class="section-title">📈 ${isAr ? 'مسار صافي الفائض والعجز الشهري' : 'Monthly Net Surplus & Deficit Trend'}</div>
          <div class="section-sub">${isAr ? 'النقاط الخضراء تمثل فائضاً مالياً والنقاط الحمراء تمثل عجزاً تشغيلياً' : 'Green points indicate monthly surplus; red points indicate operational deficit'}</div>
          ${netTrendSvg}
        </div>

        <div class="section-box">
          <div class="section-title">🗓️ ${isAr ? 'جدول الأداء المالي شهر بشهر' : 'Month-by-Month Financial Performance'}</div>
          <div class="section-sub">${isAr ? 'مقارنة دقيقة للدخل والمصروف وصافي الفائض والاتجاه الشهري (MoM)' : 'Detailed comparison of monthly inflow, outflow, net surplus, and MoM trend'}</div>
          <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>${isAr ? 'الشهر' : 'Month'}</th>
                <th>${isAr ? 'الدخل (+)' : 'Inflow (+)'}</th>
                <th>${isAr ? 'المصروف (-)' : 'Outflow (-)'}</th>
                <th>${isAr ? 'الصافي' : 'Net'}</th>
                <th>${isAr ? 'الادخار' : 'Savings'}</th>
                <th>${isAr ? 'أعلى فئة' : 'Top Category'}</th>
                <th>${isAr ? 'الاتجاه' : 'MoM'}</th>
                <th style="text-align:center;">${isAr ? 'العدد' : 'Count'}</th>
              </tr>
            </thead>
            <tbody>
              ${monthlyRowsHtml}
              <tr style="background:#F8FAFC;font-weight:800;">
                <td>${isAr ? 'الإجمالي' : 'Overall Total'}</td>
                <td class="text-pos">+${formatCurrency(data.totalIncome, language)} ${escapeHtml(sym)}</td>
                <td class="text-neg">-${formatCurrency(data.totalExpense, language)} ${escapeHtml(sym)}</td>
                <td class="${data.netSavings >= 0 ? 'text-pos' : 'text-neg'}">${data.netSavings >= 0 ? '+' : ''}${formatCurrency(data.netSavings, language)} ${escapeHtml(sym)}</td>
                <td><span class="badge ${data.netSavings >= 0 ? 'badge-pos' : 'badge-neg'}">${escapeHtml(data.savingsRateLabel)}</span></td>
                <td>-</td>
                <td>-</td>
                <td style="text-align:center;">${data.totalTransactionsCount}</td>
              </tr>
            </tbody>
          </table>
          </div>
        </div>

        <div class="page-footer">
          <span>MIZAN Financial Intelligence Report • ${escapeHtml(data.walletName)}</span>
          <span>${isAr ? 'صفحة 3 من 4' : 'Page 3 of 4'}</span>
        </div>
      </div>

      <!-- ================= PAGE 4: CATEGORY DONUT, BREAKDOWN & ASSETS ================= -->
      <div class="report-page">
        <div class="section-box">
          <div class="section-title">🍩 ${isAr ? 'توزيع المصروفات التشغيلية حسب الفئات' : 'Operational Spending Distribution'}</div>
          <div class="section-sub">${isAr ? 'أكبر فئات الصرف الفعلي (مفصولة عن الجمعيات والديون لدقة التحليل)' : 'Top operational spending categories (separated from ROSCA & loans for accuracy)'}</div>
          <div class="donut-wrap">
            ${donutSvg}
            <div style="flex:1;display:flex;flex-direction:column;gap:6px;">
              ${donutLegendHtml}
            </div>
          </div>
          <div class="cat-grid">${categoryCardsHtml}</div>
        </div>

        <div class="section-box">
          <div class="section-title">🤝 ${isAr ? 'ملخص الجمعيات والأصول والالتزامات' : 'ROSCA, Loans & Capital Movements Snapshot'}</div>
          <div class="section-sub">${isAr ? 'حركات ادخار الجمعيات والسلفيات والتحويلات المفصولة عن المصروف التشغيلي' : 'Cooperative savings circles (ROSCA), loans, and transfers tracked separately from expenses'}</div>
          <div class="assets-grid">
            <div class="asset-box">
              <div class="kpi-label">${isAr ? 'الجمعيات (ROSCA)' : 'ROSCA Circles'}</div>
              <div style="font-size:13px;margin-top:6px;">
                <div>${isAr ? 'المدفوع:' : 'Paid:'} <strong>${formatCurrency(data.assetsFlow.roscaDeposits, language)} ${escapeHtml(sym)}</strong></div>
                <div>${isAr ? 'المقبوض:' : 'Received:'} <strong>${formatCurrency(data.assetsFlow.roscaPayouts, language)} ${escapeHtml(sym)}</strong></div>
                <div style="margin-top:4px;color:${data.assetsFlow.roscaNet >= 0 ? '#059669' : '#DC2626'};font-weight:800;">
                  ${isAr ? 'الصافي:' : 'Net:'} ${data.assetsFlow.roscaNet >= 0 ? '+' : ''}${formatCurrency(data.assetsFlow.roscaNet, language)} ${escapeHtml(sym)}
                </div>
              </div>
            </div>
            <div class="asset-box" style="background:#EFF6FF;border-color:#BFDBFE;">
              <div class="kpi-label">${isAr ? 'الديون والسلفيات' : 'Debts & Loans'}</div>
              <div style="font-size:13px;margin-top:6px;">
                <div>${isAr ? 'مبالغ مدفوعة/سلف:' : 'Given/Paid:'} <strong>${formatCurrency(data.assetsFlow.loansGiven, language)} ${escapeHtml(sym)}</strong></div>
                <div>${isAr ? 'مبالغ مستردة:' : 'Collected:'} <strong>${formatCurrency(data.assetsFlow.loansCollected, language)} ${escapeHtml(sym)}</strong></div>
              </div>
            </div>
            <div class="asset-box" style="background:#F5F3FF;border-color:#DDD6FE;">
              <div class="kpi-label">${isAr ? 'التحويلات بين المحافظ' : 'Wallet Transfers'}</div>
              <div style="font-size:13px;margin-top:6px;">
                <div>${isAr ? 'صادرة:' : 'Out:'} <strong>${formatCurrency(data.assetsFlow.transfersOut, language)} ${escapeHtml(sym)}</strong></div>
                <div>${isAr ? 'واردة:' : 'In:'} <strong>${formatCurrency(data.assetsFlow.transfersIn, language)} ${escapeHtml(sym)}</strong></div>
              </div>
            </div>
          </div>
        </div>

        <div class="page-footer">
          <span>${isAr ? 'تم إصداره آلياً بواسطة نظام ميزان الذكي • سري وشخصي' : 'Generated automatically by MIZAN Smart Finance • Confidential'} • ${reportId}</span>
          <span>${isAr ? 'صفحة 4 من 4' : 'Page 4 of 4'}</span>
        </div>
      </div>
      </div>
    </body>
    </html>
  `;

  await deliverPdfHtml(htmlContent, `${reportTitle} - ${data.walletName}`);
}

/**
 * 2) COMPREHENSIVE TRANSACTION REGISTER / BANK-STYLE STATEMENT (Separate Clean PDF)
 */
export async function exportTransactionRegisterPDF(
  transactions: Transaction[],
  wallet: Wallet,
  language: Language,
  wallets: Wallet[] = [],
  customCategories: Category[] = []
): Promise<void> {
  const isAr = language === 'ar';
  const dir = isAr ? 'rtl' : 'ltr';
  const data = computeFinancialReportData(transactions, wallet, language, wallets, customCategories);
  const sym = data.currency;
  const { reportId, exportDateStr } = buildReportMeta(language);

  const registerTitle = isAr
    ? 'كشف المعاملات التفصيلي (سجل الحساب)'
    : 'Comprehensive Transaction Register';

  // Gross cash totals (excluding internal ATM cash withdrawals)
  const grossIn = data.sortedTransactions
    .filter((t) => !t.isAtmWithdrawal && t.category !== 'atm_withdrawal' && (t.type === 'income' || (t.type === 'transfer' && t.toWalletId === wallet.id)))
    .reduce((s, t) => s + t.amount, 0);
  const grossOut = data.sortedTransactions
    .filter((t) => !t.isAtmWithdrawal && t.category !== 'atm_withdrawal' && (t.type === 'expense' || (t.type === 'transfer' && t.walletId === wallet.id)))
    .reduce((s, t) => s + t.amount, 0);
  const hasCapitalMoves = Math.abs(grossIn - data.totalIncome) > 0.005 || Math.abs(grossOut - data.totalExpense) > 0.005;

  const txRowsHtml = data.sortedTransactions.slice(0, 600).map((t, idx) => {
    const isInc = t.type === 'income';
    const isExp = t.type === 'expense';
    const typeLabel = isInc
      ? (isAr ? 'دخل' : 'Income')
      : isExp
      ? (isAr ? 'مصروف' : 'Expense')
      : (isAr ? 'تحويل' : 'Transfer');
    const badgeClass = isInc ? 'badge-pos' : isExp ? 'badge-neg' : 'badge-info';
    const amtClass = isInc ? 'text-pos' : isExp ? 'text-neg' : '';
    const prefix = isInc ? '+' : isExp ? '-' : '⇄';
    const catName = resolveReportCategoryName(t.category, language, customCategories);
    const methodLabel = t.paymentMethod === 'cash'
      ? (isAr ? 'كاش' : 'Cash')
      : (isAr ? 'بطاقة/بنك' : 'Card/Bank');

    const d = new Date(t.date);
    const datePart = isNaN(d.getTime())
      ? t.date
      : d.toLocaleDateString(isAr ? 'ar-EG' : 'en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    const timePart = isNaN(d.getTime())
      ? ''
      : d.toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' });

    return `
      <tr>
        <td style="color:#64748B;font-weight:600;">${idx + 1}</td>
        <td>
          <div style="font-weight:700;color:#0F172A;">${escapeHtml(datePart)}</div>
          <div style="font-size:10px;color:#94A3B8;">${escapeHtml(timePart)}</div>
        </td>
        <td><span class="badge badge-neu">${escapeHtml(catName)}</span></td>
        <td style="color:#334155;max-width:210px;">${escapeHtml(t.description || '-')}</td>
        <td style="color:#64748B;font-size:11px;">${escapeHtml(methodLabel)}</td>
        <td><span class="badge ${badgeClass}">${typeLabel}</span></td>
        <td class="${amtClass}" style="text-align:end;white-space:nowrap;font-weight:700;">
          ${prefix}${formatCurrency(t.amount, language)} ${escapeHtml(sym)}
        </td>
      </tr>
    `;
  }).join('');

  const shareSummary = isAr
    ? `${registerTitle} - ${data.walletName} (${data.sortedTransactions.length} معاملة) | الفترة: ${data.startDateStr} - ${data.endDateStr}`
    : `${registerTitle} - ${data.walletName} (${data.sortedTransactions.length} items) | Period: ${data.startDateStr} - ${data.endDateStr}`;

  const htmlContent = `
    <!DOCTYPE html>
    <html lang="${isAr ? 'ar' : 'en'}" dir="${dir}">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>${escapeHtml(registerTitle)} - ${escapeHtml(data.walletName)}</title>
      <style>
        ${SHARED_BASE_CSS}
        .register-container {
          max-width: 860px;
          margin: 20px auto;
          background: #FFFFFF;
          border-radius: 20px;
          padding: 26px 28px;
          box-shadow: 0 6px 24px rgba(15, 23, 42, 0.06);
          border: 1px solid #E2E8F0;
        }
        @media screen and (max-width: 680px) {
    body:not(.pdf-capture-mode) .report-page,
    body:not(.pdf-capture-mode) .register-container {
      margin: 10px;
      padding: 16px 14px;
      border-radius: 16px;
    }
    body:not(.pdf-capture-mode) .hero-header { padding: 16px; }
    body:not(.pdf-capture-mode) .hero-top { flex-direction: column; gap: 10px; }
    body:not(.pdf-capture-mode) .hero-title { font-size: 18px; }
    body:not(.pdf-capture-mode) .meta-grid,
    body:not(.pdf-capture-mode) .kpi-grid { grid-template-columns: repeat(2, 1fr); gap: 8px; }
    body:not(.pdf-capture-mode) .insights-grid,
    body:not(.pdf-capture-mode) .pace-grid,
    body:not(.pdf-capture-mode) .cat-grid,
    body:not(.pdf-capture-mode) .assets-grid { grid-template-columns: 1fr; }
    body:not(.pdf-capture-mode) .donut-wrap { flex-direction: column; align-items: stretch; }
    body:not(.pdf-capture-mode) .donut-wrap svg { margin: 0 auto; }
    body:not(.pdf-capture-mode) .data-table { min-width: 580px; }
    body:not(.pdf-capture-mode) .web-bar-title { display: none; }
  }
  @media print {
          .register-container { margin: 0; max-width: none; border: none; box-shadow: none; padding: 12px; }
        }
      </style>
    </head>
    <body>
      ${Platform.OS === 'web' ? buildWebActionBarHtml(registerTitle, 'Mizan-Transaction-Register', isAr) : ''}

      <div class="register-container" id="mizan-report-root">
        <div class="hero-header" style="padding:20px 22px;margin-bottom:18px;">
          <div class="hero-top" style="margin-bottom:14px;">
            <div>
              <div class="hero-title" style="font-size:20px;">📑 ${escapeHtml(registerTitle)}</div>
              <div class="hero-sub">${isAr ? 'كشف حساب مفصل بجميع المعاملات المسجلة • تطبيق ميزان' : 'Official Account Statement & Detailed Ledger • MIZAN App'}</div>
            </div>
            <div class="hero-badge">${data.sortedTransactions.length} ${isAr ? 'معاملة' : 'Items'}</div>
          </div>
          <div class="meta-grid">
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'المحفظة' : 'Wallet'}</div>
              <div class="meta-val">${escapeHtml(data.walletName)}</div>
            </div>
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'الفترة' : 'Period'}</div>
              <div class="meta-val">${escapeHtml(data.startDateStr)} - ${escapeHtml(data.endDateStr)}</div>
            </div>
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'الدخل التشغيلي' : 'Operational Inflow'}</div>
              <div class="meta-val" style="color:#6EE7B7;">+${formatCurrency(data.totalIncome, language)} ${escapeHtml(sym)}</div>
              ${hasCapitalMoves ? `<div style="font-size:9.5px;color:#94A3B8;margin-top:2px;">${isAr ? 'شامل الجمعيات/السلفيات:' : 'Incl. ROSCA/Loans:'} +${formatCurrency(grossIn, language)}</div>` : ''}
            </div>
            <div class="meta-box">
              <div class="meta-label">${isAr ? 'المصروف والتحويلات' : 'Operational Outflow'}</div>
              <div class="meta-val" style="color:#FCA5A5;">-${formatCurrency(data.totalExpense, language)} ${escapeHtml(sym)}</div>
              ${hasCapitalMoves ? `<div style="font-size:9.5px;color:#94A3B8;margin-top:2px;">${isAr ? 'شامل الجمعيات/السلفيات:' : 'Incl. ROSCA/Loans:'} -${formatCurrency(grossOut, language)}</div>` : ''}
            </div>
          </div>
        </div>

        <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th style="width:36px;">#</th>
              <th>${isAr ? 'التاريخ والوقت' : 'Date & Time'}</th>
              <th>${isAr ? 'الفئة' : 'Category'}</th>
              <th>${isAr ? 'الوصف / البيان' : 'Description / Payee'}</th>
              <th>${isAr ? 'طريقة الدفع' : 'Method'}</th>
              <th>${isAr ? 'النوع' : 'Type'}</th>
              <th style="text-align:end;">${isAr ? 'المبلغ' : 'Amount'}</th>
            </tr>
          </thead>
          <tbody>
            ${txRowsHtml || `<tr><td colspan="7" style="text-align:center;padding:24px;color:#94A3B8;">${isAr ? 'لا توجد معاملات' : 'No transactions recorded'}</td></tr>`}
          </tbody>
        </table>
        </div>

        <div class="page-footer">
          <span>${isAr ? 'كشف معاملات ميزان • سري وشخصي' : 'MIZAN Transaction Statement • Confidential'} • ${reportId}</span>
          <span>${escapeHtml(exportDateStr)}</span>
        </div>
      </div>
    </body>
    </html>
  `;

  await deliverPdfHtml(htmlContent, `${registerTitle} - ${data.walletName}`);
}

/**
 * Backward-compatible alias (defaults to the Executive Financial Intelligence Report)
 */
export async function exportTransactionsToPDF(
  transactions: Transaction[],
  wallet: Wallet,
  language: Language,
  wallets: Wallet[] = [],
  customCategories: Category[] = []
): Promise<void> {
  return exportExecutiveReportPDF(transactions, wallet, language, wallets, customCategories);
}
