import {
  applyApiSecurityHeaders,
  hasInjectionKey,
  hashCitizenPassword,
  parseJsonBody,
  verifyFirebaseRequest,
  verifySameOriginRequest,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared.js';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  applyApiSecurityHeaders(res);

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    if (!verifySameOriginRequest(req, res)) return;

    const body = parseJsonBody(req);
    if (!body || hasInjectionKey(body)) {
      res.status(400).json({ ok: false, error: 'অবৈধ ইনপুট কাঠামো শনাক্ত হয়েছে।' });
      return;
    }

    const user = await verifyFirebaseRequest(req, res);
    if (!user) return;

    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 6 || password.length > 72) {
      res.status(400).json({
        ok: false,
        error: 'পাসওয়ার্ড কমপক্ষে ৬ থেকে ৭২ অক্ষরের মধ্যে হতে হবে।',
      });
      return;
    }

    const passwordHash = hashCitizenPassword(password);
    res.status(200).json({ ok: true, passwordHash });
  } catch {
    res.status(500).json({ ok: false, error: 'পাসওয়ার্ড এনক্রিপ্ট করতে সার্ভার ত্রুটি হয়েছে।' });
  }
}
