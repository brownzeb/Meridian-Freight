import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { Request, Response, NextFunction } from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const PORT = 3000;
const ROOT_DIR = process.cwd();
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');

if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Simple sliding-window in-memory rate limiter for /api routes
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const bucket = rateBuckets.get(ip);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    }
    bucket.count += 1;
    next();
  };
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeEnvValue(val?: string): string {
  if (!val) return '';
  return val.trim().replace(/^['"]|['"]$/g, '').trim();
}

function getValidResendKey(): string | null {
  const key = normalizeEnvValue(process.env.RESEND_API_KEY);
  if (!key) return null;
  if (/MY_|YOUR_|PLACEHOLDER|EXAMPLE|RESEND_API_KEY/i.test(key)) return null;
  if (!/^re_[A-Za-z0-9_-]{8,}$/.test(key)) return null;
  return key;
}

let lastRejectedResendKey = '';

async function startServer() {
  const app = express();

  app.set('trust proxy', 1);

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '8mb' }));
  app.use('/api', rateLimit(150, 60_000));

  // Serve uploaded package/product images safely
  app.use('/uploads', express.static(UPLOADS_DIR, { fallthrough: true }));

  // Integration readiness flags (booleans only, never expose keys)
  app.get('/api/integrations/status', (_req, res) => {
    const resendKey = getValidResendKey();
    res.json({
      resendConfigured: Boolean(resendKey && resendKey !== lastRejectedResendKey),
      cloudinaryConfigured: Boolean(
        normalizeEnvValue(process.env.CLOUDINARY_CLOUD_NAME) &&
          normalizeEnvValue(process.env.CLOUDINARY_API_KEY) &&
          normalizeEnvValue(process.env.CLOUDINARY_API_SECRET)
      ),
    });
  });

  // Secure image upload (Cloudinary when configured, local /uploads fallback)
  app.post('/api/uploads/image', async (req, res) => {
    try {
      const { dataUrl, folder } = req.body as { dataUrl?: unknown; folder?: unknown };
      if (typeof dataUrl !== 'string') {
        return res.status(400).json({ error: 'Invalid image payload.' });
      }

      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        return res.status(400).json({ error: 'Only JPEG, PNG, and WebP images are allowed.' });
      }

      const mimeType = match[1];
      const base64Data = match[2];
      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.byteLength > 5 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image size must not exceed 5 MB.' });
      }

      const safeFolder =
        typeof folder === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(folder)
          ? folder
          : 'cargo';

      const cloudName = normalizeEnvValue(process.env.CLOUDINARY_CLOUD_NAME);
      const apiKey = normalizeEnvValue(process.env.CLOUDINARY_API_KEY);
      const apiSecret = normalizeEnvValue(process.env.CLOUDINARY_API_SECRET);

      if (cloudName && apiKey && apiSecret) {
        const timestamp = Math.floor(Date.now() / 1000);
        const paramsToSign = `folder=meridian_${safeFolder}&timestamp=${timestamp}${apiSecret}`;
        const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

        const form = new URLSearchParams();
        form.append('file', dataUrl);
        form.append('api_key', apiKey);
        form.append('timestamp', String(timestamp));
        form.append('folder', `meridian_${safeFolder}`);
        form.append('signature', signature);

        const cloudRes = await fetch(
          `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
          {
            method: 'POST',
            body: form,
          }
        );

        if (!cloudRes.ok) {
          const errText = await cloudRes.text();
          console.error('Cloudinary upload failed:', errText);
          return res.status(502).json({ error: 'Image upload service failed.' });
        }

        const cloudJson = (await cloudRes.json()) as { secure_url?: string };
        return res.json({ url: cloudJson.secure_url, provider: 'cloudinary' });
      }

      const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
      const filename = `${safeFolder}_${crypto.randomUUID()}.${ext}`;
      const resolvedPath = path.resolve(UPLOADS_DIR, filename);

      if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
        return res.status(400).json({ error: 'Invalid upload path.' });
      }

      await fs.promises.writeFile(resolvedPath, buffer);
      return res.json({ url: `/uploads/${filename}`, provider: 'local' });
    } catch (error) {
      console.error('Upload error:', error);
      return res.status(500).json({ error: 'Failed to process image upload.' });
    }
  });

  // Resend transactional email notifications
  app.post('/api/notifications/email', async (req, res) => {
    try {
      const { to, subject, headline, bodyText, orderNumber, trackingNumber } = req.body as {
        to?: unknown;
        subject?: unknown;
        headline?: unknown;
        bodyText?: unknown;
        orderNumber?: unknown;
        trackingNumber?: unknown;
      };

      if (
        typeof to !== 'string' ||
        !to.includes('@') ||
        typeof subject !== 'string' ||
        typeof headline !== 'string' ||
        typeof bodyText !== 'string'
      ) {
        return res.status(400).json({ error: 'Invalid email notification payload.' });
      }

      const safeHeadline = escapeHtml(headline.slice(0, 160));
      const safeBody = escapeHtml(bodyText.slice(0, 1200));
      const safeOrder =
        typeof orderNumber === 'string' ? escapeHtml(orderNumber.slice(0, 40)) : '';
      const safeTracking =
        typeof trackingNumber === 'string' ? escapeHtml(trackingNumber.slice(0, 40)) : '';

      const html = `
        <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 28px; background: #f8fafc; color: #0f172a;">
          <div style="background: #0f172a; color: #ffffff; padding: 18px 24px; border-radius: 8px 8px 0 0;">
            <strong style="font-size: 16px; letter-spacing: -0.01em;">Meridian Freight</strong>
          </div>
          <div style="background: #ffffff; padding: 24px; border: 1px solid #e2e8f0; border-top: none; border-radius: 0 0 8px 8px;">
            <h2 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">${safeHeadline}</h2>
            <p style="margin: 0 0 16px; font-size: 15px; line-height: 1.6; color: #334155;">${safeBody}</p>
            ${
              safeOrder || safeTracking
                ? `<div style="background: #f1f5f9; padding: 12px 16px; border-radius: 6px; font-size: 13px; color: #0f172a;">
                     ${safeOrder ? `<div><strong>Order:</strong> ${safeOrder}</div>` : ''}
                     ${safeTracking ? `<div><strong>Tracking:</strong> ${safeTracking}</div>` : ''}
                   </div>`
                : ''
            }
          </div>
        </div>
      `;

      const resendKey = getValidResendKey();
      const rawFrom = normalizeEnvValue(process.env.RESEND_FROM_EMAIL);
      const fromEmail = rawFrom || 'Meridian Freight <onboarding@resend.dev>';

      if (!resendKey || resendKey === lastRejectedResendKey) {
        return res.json({
          sent: false,
          mode: 'preview',
          message: 'Valid RESEND_API_KEY not configured; notification recorded in-app.',
        });
      }

      const emailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [to],
          subject: subject.replace(/[\r\n]+/g, ' ').trim().slice(0, 160),
          html,
        }),
      });

      if (!emailRes.ok) {
        const errText = await emailRes.text();
        if (emailRes.status === 400 || emailRes.status === 401 || emailRes.status === 403) {
          lastRejectedResendKey = resendKey;
        }
        console.warn(`Resend email skipped (${emailRes.status}):`, errText);
        return res.json({
          sent: false,
          mode: 'fallback',
          message: 'Email delivery skipped because Resend rejected the key or sender; notification recorded in-app.',
        });
      }

      const data = await emailRes.json();
      return res.json({ sent: true, mode: 'live', data });
    } catch (error) {
      console.warn('Email dispatch fallback:', error);
      return res.json({
        sent: false,
        mode: 'fallback',
        message: 'Notification recorded in-app.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian Freight server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
