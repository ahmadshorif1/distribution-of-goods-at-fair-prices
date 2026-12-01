import {
  verifyCitizenPassword,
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

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const passwordHash = typeof req.body?.passwordHash === 'string' ? req.body.passwordHash : '';

  if (!password || !passwordHash) {
    res.status(400).json({ ok: false, valid: false, error: 'পাসওয়ার্ড তথ্য অনুপস্থিত।' });
    return;
  }

  const valid = verifyCitizenPassword(password, passwordHash);
  res.status(200).json({ ok: true, valid });
}
