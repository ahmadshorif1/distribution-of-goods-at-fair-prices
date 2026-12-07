import {
  PHONE_REGEX,
  applyApiSecurityHeaders,
  dispatchSmsViaGateway,
  hasInjectionKey,
  isVerifiedStaff,
  parseJsonBody,
  stripControlChars,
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

  const user = await verifyFirebaseRequest(req, res);
  if (!user) return;

  if (!(await isVerifiedStaff(user))) {
    res.status(403).json({
      ok: false,
      error: 'শুধুমাত্র অনুমোদিত অ্যাডমিন বা সাব-অ্যাডমিন SMS পাঠাতে পারবেন।',
    });
    return;
  }

  const body = parseJsonBody(req);
  if (!body || hasInjectionKey(body)) {
    res.status(400).json({ ok: false, error: 'সন্দেহজনক পে-লোড কী ব্লক করা হয়েছে।' });
    return;
  }

  const rawRecipients = Array.isArray(body.recipients) ? body.recipients : [];
  const message = stripControlChars(body.message, 500);

  if (!message || message.length > 500) {
    res.status(400).json({ ok: false, error: 'SMS বার্তা ১ থেকে ৫০০ অক্ষরের মধ্যে হতে হবে।' });
    return;
  }
  if (rawRecipients.length === 0 || rawRecipients.length > 200) {
    res.status(400).json({ ok: false, error: '১ থেকে ২০০ জন প্রাপক নির্বাচন করুন।' });
    return;
  }

  const validRecipients: Array<{ phone: string; name?: string }> = [];
  for (const r of rawRecipients) {
    const rec = r as { phone?: unknown; name?: unknown } | null;
    const p = typeof rec?.phone === 'string' ? rec.phone.trim() : '';
    if (PHONE_REGEX.test(p)) {
      validRecipients.push({
        phone: p,
        name: typeof rec?.name === 'string' ? stripControlChars(rec.name, 100) : undefined,
      });
    }
  }

  if (validRecipients.length === 0) {
    res.status(400).json({ ok: false, error: 'কোনো বৈধ ১১ ডিজিটের মোবাইল নম্বর পাওয়া যায়নি।' });
    return;
  }

  const gatewayConfigured = Boolean((process.env.SMS_GATEWAY_URL || '').trim());
  if (!gatewayConfigured) {
    res.status(200).json({
      ok: true,
      deliveryMode: 'preview',
      status: 'queued_gateway_unconfigured',
      count: validRecipients.length,
    });
    return;
  }

  let sentCount = 0;
  let failedCount = 0;
  for (const rec of validRecipients) {
    const st = await dispatchSmsViaGateway(rec.phone, message);
    if (st === 'sent') sentCount += 1;
    else failedCount += 1;
  }

  res.status(200).json({
    ok: true,
    deliveryMode: 'sms_gateway',
    status: sentCount > 0 ? 'sent' : 'failed',
    count: sentCount,
    failedCount,
  });
}
