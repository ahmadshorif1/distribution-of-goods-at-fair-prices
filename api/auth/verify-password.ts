import {
  applyApiSecurityHeaders,
  hasInjectionKey,
  parseJsonBody,
  verifyCitizenPassword,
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
      res.status(400).json({ ok: false, valid: false, error: 'অবৈধ ইনপুট কাঠামো শনাক্ত হয়েছে।' });
      return;
    }

    const user = await verifyFirebaseRequest(req, res);
    if (!user) return;

    const password = typeof body.password === 'string' ? body.password : '';
    const passwordHash = typeof body.passwordHash === 'string' ? body.passwordHash : '';

    if (!password || !passwordHash || password.length > 128 || passwordHash.length > 300) {
      res.status(400).json({ ok: false, valid: false, error: 'পাসওয়ার্ড তথ্য সঠিক নয় বা অনুপস্থিত।' });
      return;
    }

    const valid = verifyCitizenPassword(password, passwordHash);
    res.status(200).json({ ok: true, valid });
  } catch {
    res.status(500).json({ ok: false, valid: false, error: 'পাসওয়ার্ড যাচাই করতে সার্ভার ত্রুটি হয়েছে।' });
  }
}
