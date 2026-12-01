import {
  PHONE_REGEX,
  dispatchSmsViaGateway,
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

  if (!user.emailVerified) {
    res.status(403).json({ ok: false, error: 'ভেরিফাইড অ্যাকাউন্ট প্রয়োজন।' });
    return;
  }

  const rawRecipients = Array.isArray(req.body?.recipients) ? req.body.recipients : [];
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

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
        name: typeof rec?.name === 'string' ? rec.name.slice(0, 100) : undefined,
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
