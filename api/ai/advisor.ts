/**
 * Vercel Serverless Function: POST /api/ai/advisor
 *
 * Secure server-side proxy for Google Gemini (gemini-2.5-flash) Financial Advisor.
 * Reads GEMINI_API_KEY strictly from server environment variables.
 * Receives ONLY aggregated operational metrics from financialEngine (no raw PII).
 */

const MAX_QUESTION_LENGTH = 500;
const MAX_HISTORY_ITEMS = 6;

interface FinancialSummaryPayload {
  walletName: string;
  currency: string;
  cashBalance: number;
  monthlyIncome: number;
  monthlyExpense: number;
  monthlyNet: number;
  savingsRate: number;
  allTimeIncome: number;
  allTimeExpense: number;
  allTimeNet: number;
  roscaNetBalance: number;
  activeCirclesCount: number;
  topCategories: { name: string; amount: number; percent: number }[];
  budgets?: { category: string; spent: number; limit: number }[];
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error: 'AI advisor not configured on server',
        code: 'MISSING_API_KEY',
      });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    const language: 'ar' | 'en' = body?.language === 'en' ? 'en' : 'ar';
    const summary: FinancialSummaryPayload | null = body?.summary || null;
    const rawHistory = Array.isArray(body?.history) ? body.history : [];

    if (!question) {
      return res.status(400).json({ error: 'question is required' });
    }
    if (question.length > MAX_QUESTION_LENGTH) {
      return res.status(400).json({ error: 'Question too long (max 500 chars)' });
    }

    const systemPrompt =
      language === 'ar'
        ? [
            'أنت "مستشار ميزان المالي" (MIZAN AI) — مستشار مالي شخصي ذكي ومختصر لمستخدمي تطبيق ميزان في الوطن العربي والخليج.',
            'قواعد صارمة:',
            '1. اعتمد فقط على الأرقام الحقيقية المرفقة في ملخص المحفظة أدناه، ولا تخترع أي رقم غير موجود.',
            '2. تكلّم بعربية واضحة وودودة ومختصرة جداً (نقاط عملية قصيرة، بدون مقدمات طويلة).',
            '3. استخدم نفس عملة المحفظة الموجودة في الملخص بدقة.',
            '4. لو في جمعية (ROSCA) أو ميزانية قريبة من الحد، نبّه المستخدم بنصيحة عملية.',
            '5. لا تقدّم استشارات قانونية أو توصيات أسهم محددة؛ ركّز على إدارة المصاريف، الادخار، الميزانية، والالتزامات.',
          ].join('\n')
        : [
            'You are MIZAN AI — a concise, practical personal finance advisor inside the MIZAN app.',
            'Strict rules:',
            '1. Ground every answer strictly in the provided financial summary below. Never invent numbers.',
            '2. Keep replies crisp, friendly, and actionable (short bullet points, no fluff).',
            '3. Always format amounts in the wallet currency provided.',
            '4. Highlight budget overruns or ROSCA (money circle) cashflow impacts when relevant.',
            '5. Focus on budgeting, savings, spending habits, and cashflow (no specific stock picking or legal advice).',
          ].join('\n');

    const summaryText = summary
      ? `USER FINANCIAL SNAPSHOT (Unified Operational Metrics):
- Wallet: ${summary.walletName} (${summary.currency})
- Current Available Cash Balance: ${summary.cashBalance} ${summary.currency}
- This Month Operational Income: ${summary.monthlyIncome} ${summary.currency}
- This Month Operational Outflow (Expenses + Outgoing Transfers): ${summary.monthlyExpense} ${summary.currency}
- This Month Net Surplus/Deficit: ${summary.monthlyNet} ${summary.currency} (Savings Rate: ${summary.savingsRate}%)
- Overall Recorded Operational Income: ${summary.allTimeIncome} ${summary.currency}
- Overall Recorded Operational Outflow: ${summary.allTimeExpense} ${summary.currency}
- Overall Operational Net Surplus: ${summary.allTimeNet} ${summary.currency}
- ROSCA (Jameya) Active Circles: ${summary.activeCirclesCount}, Net ROSCA Asset/Obligation: ${summary.roscaNetBalance} ${summary.currency}
- Top Spending Categories (This Month): ${
          summary.topCategories && summary.topCategories.length > 0
            ? summary.topCategories.map((c) => `${c.name}: ${c.amount} ${summary.currency} (${c.percent}%)`).join(', ')
            : 'None recorded yet'
        }${
          summary.budgets && summary.budgets.length > 0
            ? `\n- Active Budgets: ${summary.budgets.map((b) => `${b.category}: ${b.spent}/${b.limit} ${summary.currency}`).join(', ')}`
            : ''
        }`
      : 'No wallet summary available.';

    const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];

    // Include bounded recent conversation history
    const trimmedHistory = rawHistory.slice(-MAX_HISTORY_ITEMS);
    for (const item of trimmedHistory) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
      contents.push({
        role: item.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: item.text.slice(0, 600) }],
      });
    }

    // Current user question anchored with live financial snapshot
    contents.push({
      role: 'user',
      parts: [{ text: `${summaryText}\n\nUSER QUESTION:\n${question}` }],
    });

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const geminiResponse = await fetch(geminiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 650,
        },
      }),
    });

    if (!geminiResponse.ok) {
      const errText = await geminiResponse.text();
      console.error('Gemini API error:', geminiResponse.status, errText);
      return res.status(502).json({ error: 'Upstream Gemini request failed' });
    }

    const data = await geminiResponse.json();
    const reply =
      data?.candidates?.[0]?.content?.parts
        ?.map((p: any) => p?.text || '')
        .join('')
        .trim() || '';

    if (!reply) {
      return res.status(502).json({ error: 'Empty AI response' });
    }

    return res.status(200).json({
      reply,
      model: 'gemini-2.5-flash',
    });
  } catch (error: any) {
    console.error('ai/advisor handler error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
