import crypto from 'node:crypto';
import {
  PHONE_REGEX,
  dispatchSmsViaGateway,
  signOtpChallenge,
  verifyFirebaseRequest,
  type ApiRequest,
  type ApiResponse,
} from '../_lib/shared';

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;

  const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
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
