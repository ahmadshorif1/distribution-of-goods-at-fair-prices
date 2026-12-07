import crypto from 'node:crypto';
import {
  PHONE_REGEX,
  applyApiSecurityHeaders,
  dispatchSmsViaGateway,
  hasInjectionKey,
  parseJsonBody,
  signOtpChallenge,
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

  if (!verifySameOriginRequest(req, res)) return;

  const body = parseJsonBody(req);
  if (!body || hasInjectionKey(body)) {
    res.status(400).json({ ok: false, error: 'অবৈধ ইনপুট কাঠামো শনাক্ত হয়েছে।' });
    return;
  }

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;

  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  if (!PHONE_REGEX.test(phone)) {
    res.status(400).json({ ok: false, error: 'সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর দিন।' });
    return;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = Date.now() + 5 * 60 * 1000;
  const otpToken = signOtpChallenge(user.uid, phone, code, expiresAt);

  const smsText = `জনসেবা ন্যায্যমূল্য কেন্দ্র: আপনার মোবাইল যাচাইকরণ OTP কোড হলো ${code} (মেয়াদ ৫ মিনিট)।`;
  const gatewayStatus = await dispatchSmsViaGateway(phone, smsText);

  if (gatewayStatus === 'sent') {
    res.status(200).json({
      ok: true,
      deliveryMode: 'sms_gateway',
      expiresInSeconds: 300,
      otpToken,
    });
    return;
  }

  res.status(200).json({
    ok: true,
    deliveryMode: 'preview',
    previewOtp: code,
    expiresInSeconds: 300,
    otpToken,
  });
}
