import {
  OTP_REGEX,
  PHONE_REGEX,
  applyApiSecurityHeaders,
  hasInjectionKey,
  parseJsonBody,
  verifyFirebaseRequest,
  verifyOtpChallenge,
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

  if (!verifySameOriginRequest(req, res)) return;

  const body = parseJsonBody(req);
  if (!body || hasInjectionKey(body)) {
    res.status(400).json({ ok: false, error: 'অবৈধ ইনপুট কাঠামো শনাক্ত হয়েছে।' });
    return;
  }

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;

  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const otpToken = typeof body.otpToken === 'string' ? body.otpToken.trim() : '';

  if (!PHONE_REGEX.test(phone) || !OTP_REGEX.test(code)) {
    res.status(400).json({ ok: false, error: 'সঠিক ১১ ডিজিটের নম্বর ও ৬ ডিজিটের OTP কোড দিন।' });
    return;
  }

  if (!otpToken || otpToken.length > 400) {
    res.status(400).json({
      ok: false,
      error: 'OTP পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে নতুন OTP পাঠান।',
    });
    return;
  }

  const check = verifyOtpChallenge(otpToken, user.uid, phone, code);
  if (!check.ok) {
    res.status(400).json({ ok: false, error: check.error || 'OTP কোডটি সঠিক নয়।' });
    return;
  }

  res.status(200).json({ ok: true, verified: true, phone });
}
