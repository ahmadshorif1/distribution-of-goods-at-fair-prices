import type { ApiRequest, ApiResponse } from './_lib/shared.js';

export default function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' });
    return;
  }
  res.status(200).json({
    ok: true,
    smsGatewayConfigured: Boolean((process.env.SMS_GATEWAY_URL || '').trim()),
  });
}
