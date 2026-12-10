/**
 * Vercel Serverless Function: POST /api/ai/scan-receipt
 *
 * Secure server-side proxy for Google Cloud Vision OCR.
 * Reads GOOGLE_VISION_API_KEY strictly from server environment variables
 * (never exposed via EXPO_PUBLIC_* in browser or mobile bundles).
 */

const MAX_BASE64_LENGTH = 10 * 1024 * 1024; // ~7.5MB raw image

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
    const apiKey = process.env.GOOGLE_VISION_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: 'OCR service not configured on server' });
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const imageBase64 = body?.imageBase64;

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ error: 'imageBase64 is required' });
    }

    if (imageBase64.length > MAX_BASE64_LENGTH) {
      return res.status(413).json({ error: 'Image payload too large' });
    }

    const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');

    const visionUrl = `https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(apiKey)}`;
    const visionResponse = await fetch(visionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            image: { content: cleanBase64 },
            features: [{ type: 'TEXT_DETECTION', maxResults: 1 }],
            imageContext: { languageHints: ['ar', 'en'] },
          },
        ],
      }),
    });

    if (!visionResponse.ok) {
      const errText = await visionResponse.text();
      console.error('Google Vision API error:', visionResponse.status, errText);
      return res.status(502).json({ error: 'Upstream OCR request failed' });
    }

    const data = await visionResponse.json();
    const text =
      data?.responses?.[0]?.textAnnotations?.[0]?.description ||
      data?.responses?.[0]?.fullTextAnnotation?.text ||
      '';

    return res.status(200).json({ text });
  } catch (error: any) {
    console.error('scan-receipt handler error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
