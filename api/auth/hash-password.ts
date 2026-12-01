import {
  hashCitizenPassword,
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
  if (password.length < 6 || password.length > 72) {
    res.status(400).json({
      ok: false,
      error: 'পাসওয়ার্ড কমপক্ষে ৬ থেকে ৭২ অক্ষরের মধ্যে হতে হবে।',
    });
    return;
  }

  const passwordHash = hashCitizenPassword(password);
  res.status(200).json({ ok: true, passwordHash });
}
