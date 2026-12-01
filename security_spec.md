# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Master Admin & Role Isolation**: Only verified Google users (`email_verified == true`) listed in `/admins/{email}` or the bootstrapped owner (`ahmadshorif00001@gmail.com`) may modify admins, sub-admins, program settings, or product prices. Citizens cannot self-assign `admin`, `sub_admin`, or `approved` status.
2. **Unique NID Enforcement**: Beneficiaries are keyed strictly by `/beneficiaries/{nidNumber}` (`^[0-9]{10,17}$`), preventing duplicate NID signups. Citizens creating their own registration MUST start with `status == 'pending'`, `registeredBy == 'citizen'`, and `ownerUid == request.auth.uid`.
3. **Locked Day & Approved Status Enforcement**: A `/distributions/{scheduleId_nidNumber}` record can ONLY be created by verified Admin or Sub-Admin staff when:
   - The target `/schedules/{scheduleId}` exists and `isLocked == false`.
   - The target `/beneficiaries/{nidNumber}` exists and `status == 'approved'`.
   - The document ID strictly equals `scheduleId + '_' + nidNumber`, guaranteeing at most one delivery per beneficiary per schedule date (immutable, no updates/deletes by sub-admins or citizens).
4. **PII Isolation**: `/beneficiaries/{nidNumber}` contains NID, phone, and parent names. Only Admin/Sub-Admin staff or the verified owner (`ownerUid == request.auth.uid` or `ownerEmail == request.auth.token.email`) may `get` or `list` records.
5. **Temporal & Structural Integrity**: All `createdAt`, `updatedAt`, and `confirmedAt` fields must equal `request.time`. Strict `hasAll` + `hasOnly` key checks prevent shadow/ghost fields.

## 2. "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Email Spoofing**: Request with `auth.token.email == 'ahmadshorif00001@gmail.com'` and `email_verified == false` attempting to write `/settings/program`.
2. **Self-Approval Escalation**: Citizen creating `/beneficiaries/1234567890` with `status: 'approved'` instead of `'pending'`.
3. **Ghost Field Injection**: Citizen creating `/beneficiaries/1234567890` with an extra field `isVip: true`.
4. **Privilege Escalation on Profile Update**: Citizen updating their own `/beneficiaries/1234567890` to change `status` from `'pending'` to `'approved'`.
5. **Cross-User PII Read**: Citizen A attempting `get(/beneficiaries/9876543210)` belonging to Citizen B.
6. **Blanket Beneficiary List Scrape**: Citizen attempting `list(/beneficiaries)` without filtering to their own `ownerUid`/`ownerEmail`.
7. **Locked Day Scan Bypass**: Sub-Admin attempting `create` on `/distributions/sched1_1234567890` when `schedules/sched1.isLocked == true`.
8. **Unapproved Beneficiary Scan Bypass**: Sub-Admin attempting `create` on `/distributions/sched1_1234567890` when `beneficiaries/1234567890.status == 'pending'`.
9. **Duplicate Delivery Tampering**: Sub-Admin attempting `update` on `/distributions/sched1_1234567890` to overwrite `confirmedAt`.
10. **Non-Deterministic Distribution ID Spoof**: Sub-Admin attempting `create` on `/distributions/custom_id` where `recordId != scheduleId + '_' + nidNumber`.
11. **Timestamp Forgery**: Client attempting `create` on `/beneficiaries/1234567890` with `createdAt` set to a past client date instead of `request.time`.
12. **Resource Exhaustion / ID Poisoning**: Client attempting `create` on `/products/<200-char-invalid-id>` or a 1MB string in `name`.
