import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  Camera,
  CreditCard,
  Droplets,
  FileText,
  Lock,
  Mail,
  MapPin,
  Phone,
  Save,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import { updateProfile } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { hashPasswordOnServer } from '../services/gateway';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  BOOTSTRAPPED_ADMIN_PROFILE,
  VALIDATION_RULES,
  type AdminProfile,
} from '../types';
import { compressPortraitImage, normalizeBdPhone, normalizeDigits, normalizeEmail } from '../utils/helpers';

interface AdminProfileModalProps {
  open: boolean;
  staffUid: string;
  staffEmail: string;
  profile: AdminProfile | null;
  onClose: () => void;
  onSaved: (updated: AdminProfile, notice?: string) => void;
}

export interface StoredLocalAdminProfile {
  profile: AdminProfile;
  localUpdatedAtMs: number;
  syncedToFirestore: boolean;
}

const LOCAL_PROFILE_PREFIX = 'tcb_admin_profile_';
const BLOOD_GROUPS = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;
const CONTACT_EMAIL_REGEX = /^[^/\s@]+@[^/\s@]+\.[^/\s@]+$/;
const PHOTO_DATA_URL_REGEX = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

function cleanStringField(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export function readLocalAdminProfileRecord(email: string): StoredLocalAdminProfile | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_PROFILE_PREFIX}${email}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const storedEmail = typeof parsed.email === 'string' ? normalizeEmail(parsed.email) : '';
    const storedName = cleanStringField(parsed.name, VALIDATION_RULES.NAME_MAX);
    if (storedEmail !== normalizeEmail(email) || storedName.length < 2) {
      return null;
    }

    const rawPhoto = typeof parsed.photoUrl === 'string' ? parsed.photoUrl.trim() : '';
    const safePhoto =
      rawPhoto &&
      rawPhoto.length <= VALIDATION_RULES.PHOTO_MAX_LENGTH &&
      PHOTO_DATA_URL_REGEX.test(rawPhoto)
        ? rawPhoto
        : '';

    const rawBlood = cleanStringField(parsed.bloodGroup, 3);
    const safeBlood = (BLOOD_GROUPS as readonly string[]).includes(rawBlood) ? rawBlood : '';

    const rawContactEmail = cleanStringField(parsed.contactEmail, 160).toLowerCase();
    const safeContactEmail =
      rawContactEmail && CONTACT_EMAIL_REGEX.test(rawContactEmail) ? rawContactEmail : '';

    const profile: AdminProfile = {
      email: storedEmail,
      name: storedName,
      nidNumber: cleanStringField(parsed.nidNumber, 17) || undefined,
      phone: cleanStringField(parsed.phone, 11) || undefined,
      altPhone: cleanStringField(parsed.altPhone, 11),
      designation: cleanStringField(parsed.designation, 80) || undefined,
      fatherName: cleanStringField(parsed.fatherName, VALIDATION_RULES.NAME_MAX),
      motherName: cleanStringField(parsed.motherName, VALIDATION_RULES.NAME_MAX),
      dateOfBirth: cleanStringField(parsed.dateOfBirth, 10),
      bloodGroup: safeBlood,
      contactEmail: safeContactEmail,
      officeName: cleanStringField(parsed.officeName, 120),
      address: cleanStringField(parsed.address, VALIDATION_RULES.LOCATION_MAX),
      bio: cleanStringField(parsed.bio, 300),
      photoUrl: safePhoto,
    };

    return {
      profile,
      localUpdatedAtMs:
        typeof parsed.localUpdatedAtMs === 'number' && Number.isFinite(parsed.localUpdatedAtMs)
          ? parsed.localUpdatedAtMs
          : 0,
      syncedToFirestore: parsed.syncedToFirestore === true,
    };
  } catch {
    return null;
  }
}

export function readLocalAdminProfile(email: string): AdminProfile | null {
  return readLocalAdminProfileRecord(email)?.profile || null;
}

export function writeLocalAdminProfile(
  email: string,
  profile: AdminProfile,
  options?: { syncedToFirestore?: boolean; updatedAtMs?: number }
): void {
  try {
    localStorage.setItem(
      `${LOCAL_PROFILE_PREFIX}${email}`,
      JSON.stringify({
        email: profile.email,
        name: profile.name,
        nidNumber: profile.nidNumber || undefined,
        phone: profile.phone || undefined,
        altPhone: profile.altPhone || '',
        designation: profile.designation || undefined,
        fatherName: profile.fatherName || '',
        motherName: profile.motherName || '',
        dateOfBirth: profile.dateOfBirth || '',
        bloodGroup: profile.bloodGroup || '',
        contactEmail: profile.contactEmail || '',
        officeName: profile.officeName || '',
        address: profile.address || '',
        bio: profile.bio || '',
        photoUrl: profile.photoUrl || '',
        localUpdatedAtMs: options?.updatedAtMs ?? Date.now(),
        syncedToFirestore: options?.syncedToFirestore ?? true,
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

export const AdminProfileModal: React.FC<AdminProfileModalProps> = ({
  open,
  staffUid,
  staffEmail,
  profile,
  onClose,
  onSaved,
}) => {
  const isBootstrapped = staffEmail === BOOTSTRAPPED_ADMIN_EMAIL;

  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('');
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [nidNumber, setNidNumber] = useState('');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [officeName, setOfficeName] = useState('');
  const [address, setAddress] = useState('');
  const [bio, setBio] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(profile?.name || (isBootstrapped ? BOOTSTRAPPED_ADMIN_PROFILE.name : ''));
    setDesignation(profile?.designation || 'সুপার অ্যাডমিন');
    setFatherName(profile?.fatherName || '');
    setMotherName(profile?.motherName || '');
    setNidNumber(profile?.nidNumber || (isBootstrapped ? BOOTSTRAPPED_ADMIN_PROFILE.nidNumber : ''));
    setPhone(profile?.phone || (isBootstrapped ? BOOTSTRAPPED_ADMIN_PROFILE.phone : ''));
    setAltPhone(profile?.altPhone || '');
    setDateOfBirth(profile?.dateOfBirth || '');
    setBloodGroup(profile?.bloodGroup || '');
    setContactEmail(profile?.contactEmail || '');
    setOfficeName(profile?.officeName || '');
    setAddress(profile?.address || '');
    setBio(profile?.bio || '');
    setPhotoUrl(profile?.photoUrl || '');
    setError(null);
  }, [open, profile, isBootstrapped]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, saving, onClose]);

  if (!open) return null;

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('অনুগ্রহ করে সঠিক ছবি (JPG, PNG বা WEBP) নির্বাচন করুন।');
      return;
    }
    setUploadingPhoto(true);
    setError(null);
    try {
      const compressed = await compressPortraitImage(file);
      if (compressed.length > VALIDATION_RULES.PHOTO_MAX_LENGTH) {
        setError('ছবির সাইজ অনেক বড়। অনুগ্রহ করে ছোট আকারের ছবি নির্বাচন করুন।');
        return;
      }
      setPhotoUrl(compressed);
    } catch {
      setError('ছবি প্রসেস করতে ব্যর্থ হয়েছে। অন্য একটি ছবি দিয়ে চেষ্টা করুন।');
    } finally {
      setUploadingPhoto(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = name.trim().slice(0, VALIDATION_RULES.NAME_MAX);
    const cleanDesignation = designation.trim().slice(0, 80);
    const cleanFatherName = fatherName.trim().slice(0, VALIDATION_RULES.NAME_MAX);
    const cleanMotherName = motherName.trim().slice(0, VALIDATION_RULES.NAME_MAX);
    const cleanNid = normalizeDigits(nidNumber).replace(/[^\d]/g, '').trim();
    const cleanPhone = normalizeBdPhone(phone.trim());
    const rawAltPhone = altPhone.trim();
    const cleanAltPhone = rawAltPhone ? normalizeBdPhone(rawAltPhone) : '';
    const cleanDob = dateOfBirth.trim();
    const cleanBlood = (BLOOD_GROUPS as readonly string[]).includes(bloodGroup) ? bloodGroup : '';
    const cleanContactEmail = contactEmail.trim().toLowerCase().slice(0, 160);
    const cleanOfficeName = officeName.trim().slice(0, 120);
    const cleanAddress = address.trim().slice(0, VALIDATION_RULES.LOCATION_MAX);
    const cleanBio = bio.trim().slice(0, 300);
    const cleanPhoto = photoUrl.trim();

    if (cleanName.length < 2) {
      setError('পূর্ণ নাম / রিয়েল NID নাম দিন (কমপক্ষে ২ অক্ষর)।');
      return;
    }
    if (!VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
      setError('সঠিক ১০ থেকে ১৭ ডিজিটের NID নম্বর দিন।');
      return;
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setError('পাসওয়ার্ড হিসেবে সঠিক ১১ ডিজিটের মোবাইল নম্বর দিন (যেমন: 01756447869)।');
      return;
    }
    if (cleanAltPhone && !VALIDATION_RULES.PHONE_REGEX.test(cleanAltPhone)) {
      setError('বিকল্প মোবাইল নম্বরটি সঠিক ১১ ডিজিটের হতে হবে (যেমন: 01XXXXXXXXX)।');
      return;
    }
    if (cleanDob && !VALIDATION_RULES.DATE_REGEX.test(cleanDob)) {
      setError('সঠিক জন্ম তারিখ নির্বাচন করুন (YYYY-MM-DD)।');
      return;
    }
    if (cleanContactEmail && !CONTACT_EMAIL_REGEX.test(cleanContactEmail)) {
      setError('সঠিক যোগাযোগের ইমেইল ঠিকানা দিন (অথবা ঘরটি খালি রাখুন)।');
      return;
    }
    if (
      cleanPhoto &&
      (cleanPhoto.length > VALIDATION_RULES.PHOTO_MAX_LENGTH ||
        !PHOTO_DATA_URL_REGEX.test(cleanPhoto))
    ) {
      setError('ছবির ফরম্যাট বা সাইজ অনুমোদিত নয়।');
      return;
    }

    setSaving(true);
    try {
      const nextProfile: AdminProfile = {
        email: staffEmail,
        name: cleanName,
        nidNumber: cleanNid,
        phone: cleanPhone,
        altPhone: cleanAltPhone,
        designation: cleanDesignation || 'সুপার অ্যাডমিন',
        fatherName: cleanFatherName,
        motherName: cleanMotherName,
        dateOfBirth: cleanDob,
        bloodGroup: cleanBlood,
        contactEmail: cleanContactEmail,
        officeName: cleanOfficeName,
        address: cleanAddress,
        bio: cleanBio,
        photoUrl: cleanPhoto,
      };

      const fullFields = {
        name: cleanName,
        nidNumber: cleanNid,
        phone: cleanPhone,
        altPhone: cleanAltPhone,
        designation: cleanDesignation,
        fatherName: cleanFatherName,
        motherName: cleanMotherName,
        dateOfBirth: cleanDob,
        bloodGroup: cleanBlood,
        contactEmail: cleanContactEmail,
        officeName: cleanOfficeName,
        address: cleanAddress,
        bio: cleanBio,
        photoUrl: cleanPhoto,
      };

      let savedFullAdminDoc = false;
      const adminRef = doc(db, 'admins', staffEmail);

      try {
        const existingSnap = await getDoc(adminRef);
        if (existingSnap.exists()) {
          await updateDoc(adminRef, {
            ...fullFields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(adminRef, {
            email: staffEmail,
            ...fullFields,
            addedBy: staffEmail,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        savedFullAdminDoc = true;
      } catch (adminErr) {
        console.warn('Full /admins profile save fallback:', adminErr);
        // Step 1 fallback: previous ruleset fields (name, nidNumber, phone, designation, address, photoUrl)
        try {
          const existingSnap = await getDoc(adminRef);
          const basicFields = {
            name: cleanName,
            nidNumber: cleanNid,
            phone: cleanPhone,
            designation: cleanDesignation,
            address: cleanAddress,
            photoUrl: cleanPhoto,
            updatedAt: serverTimestamp(),
          };
          if (existingSnap.exists()) {
            await updateDoc(adminRef, basicFields);
          } else {
            await setDoc(adminRef, {
              email: staffEmail,
              ...basicFields,
              addedBy: staffEmail,
              createdAt: serverTimestamp(),
            });
          }
        } catch {
          // Step 2 fallback: minimal core name field
          try {
            const existingSnap = await getDoc(adminRef);
            if (existingSnap.exists()) {
              await updateDoc(adminRef, { name: cleanName });
            } else {
              await setDoc(adminRef, {
                email: staffEmail,
                name: cleanName,
                addedBy: staffEmail,
                createdAt: serverTimestamp(),
              });
            }
          } catch {
            // ignore if legacy rule denies /admins write
          }
        }
      }

      // Update Firebase Auth displayName for consistency
      if (auth.currentUser && auth.currentUser.displayName !== cleanName) {
        try {
          await updateProfile(auth.currentUser, { displayName: cleanName });
        } catch {
          // non-fatal
        }
      }

      // Sync NID name, NID number, phone & server-hashed password to /citizenAccounts/{email}
      try {
        const currentToken = await auth.currentUser?.getIdToken();
        const hashRes = await hashPasswordOnServer(cleanPhone, currentToken);
        if (hashRes.ok && hashRes.passwordHash) {
          const accRef = doc(db, 'citizenAccounts', staffEmail);
          const accSnap = await getDoc(accRef);
          if (accSnap.exists()) {
            await updateDoc(accRef, {
              nidName: cleanName,
              nidNumber: cleanNid,
              phone: cleanPhone,
              passwordHash: hashRes.passwordHash,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(accRef, {
              ownerUid: staffUid,
              ownerEmail: staffEmail,
              nidName: cleanName,
              nidNumber: cleanNid,
              phone: cleanPhone,
              passwordHash: hashRes.passwordHash,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          try {
            localStorage.setItem(
              `tcb_citizen_account_${staffEmail}`,
              JSON.stringify({
                id: staffEmail,
                ownerUid: staffUid,
                ownerEmail: staffEmail,
                nidName: cleanName,
                nidNumber: cleanNid,
                phone: cleanPhone,
                passwordHash: hashRes.passwordHash,
              })
            );
          } catch {
            // ignore storage errors
          }
        }
      } catch (accErr) {
        console.warn('Admin citizenAccounts sync fallback:', accErr);
      }

      // Mirror locally with timestamp so edited fields never revert before rules are published
      writeLocalAdminProfile(staffEmail, nextProfile, {
        syncedToFirestore: savedFullAdminDoc,
        updatedAtMs: Date.now(),
      });

      const notice = savedFullAdminDoc
        ? 'অ্যাডমিন প্রোফাইল ও নামসহ সকল তথ্য সফলভাবে আপডেট হয়েছে।'
        : 'অ্যাডমিন প্রোফাইল ও নাম আপডেট হয়েছে! (সব ডিভাইসে অতিরিক্ত তথ্য ও ছবি সিঙ্ক করতে Firebase Console-এ আপডেটেড firestore.rules পাবলিশ করুন।)';

      onSaved(nextProfile, notice);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'প্রোফাইল আপডেট করা যায়নি।');
    } finally {
      setSaving(false);
    }
  };

  const initials =
    (name || staffEmail || 'AD')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'AD';

  const inputClass =
    'w-full rounded-xl border border-sky-400/30 bg-[#08163A] px-3 py-2 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-profile-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div className="glass-card-3d relative w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl border border-cyan-400/45 bg-[#061435] shadow-[0_0_50px_rgba(6,182,212,0.3)] overflow-hidden">
        {/* Sticky Modal Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-700/70 bg-[#061435]/95 px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="orb-3d-blue flex h-9 w-9 items-center justify-center rounded-xl text-white shrink-0">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 id="admin-profile-modal-title" className="text-base font-bold text-white truncate">
                অ্যাডমিন প্রোফাইল এডিট করুন
              </h2>
              <p className="text-[11px] text-cyan-200/90">
                নামসহ সকল তথ্য আপডেট করুন — নাম, NID ও মোবাইল পরিবর্তন করলে পরবর্তী লগইনে নতুন তথ্য ব্যবহৃত হবে
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-slate-700 bg-slate-900/70 p-1.5 text-slate-300 hover:text-white cursor-pointer disabled:opacity-50"
            aria-label="বন্ধ করুন"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form noValidate onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* Profile Photo Picker */}
          <div className="flex items-center gap-4 rounded-xl border border-cyan-500/30 bg-[#040d26]/85 p-3.5">
            <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border-2 border-cyan-400/60 bg-gradient-to-br from-blue-600 to-cyan-500 flex items-center justify-center text-lg font-bold text-white shadow-lg">
              {photoUrl ? (
                <img
                  src={photoUrl}
                  alt="Admin profile"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>{initials}</span>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-xs font-semibold text-white">প্রোফাইল ছবি (ঐচ্ছিক)</p>
              <p className="text-[10.5px] text-slate-400">JPG, PNG বা WEBP ছবি নির্বাচন করুন (স্বয়ংক্রিয়ভাবে কমপ্রেস হবে)</p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/45 bg-cyan-950/65 px-3 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-900/65 cursor-pointer transition-colors">
                  <Camera className="h-3.5 w-3.5" />
                  <span>{uploadingPhoto ? 'প্রসেস হচ্ছে...' : photoUrl ? 'ছবি পরিবর্তন' : 'ছবি আপলোড'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploadingPhoto}
                    onChange={handlePhotoChange}
                    className="hidden"
                  />
                </label>
                {photoUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoUrl('')}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-950/50 px-2.5 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-900/50 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>মুছুন</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Section 1: Core Identity & Login Info */}
          <div className="rounded-xl border border-sky-400/25 bg-[#040d26]/55 p-3.5 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-300">
              মূল পরিচয় ও লগইন তথ্য
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-100">
                  <UserRound className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    পূর্ণ নাম / রিয়েল NID নাম <span className="text-rose-400">*</span>
                  </span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_RULES.NAME_MAX}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError(null);
                  }}
                  placeholder="যেমন: MD. HUMAUN KOBIR SHORIF"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span>পদবি / পরিচয়</span>
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="যেমন: সুপার অ্যাডমিন / ডিলার"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-100">
                  <CreditCard className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    NID নম্বর (১০-১৭ ডিজিট) <span className="text-rose-400">*</span>
                  </span>
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={17}
                  value={nidNumber}
                  onChange={(e) => {
                    setNidNumber(normalizeDigits(e.target.value).replace(/[^\d]/g, ''));
                    setError(null);
                  }}
                  placeholder="9550745864"
                  className={`font-mono ${inputClass}`}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-100">
                  <Phone className="h-3.5 w-3.5 text-emerald-400" />
                  <span>
                    মোবাইল নম্বর (লগইন পাসওয়ার্ড) <span className="text-rose-400">*</span>
                  </span>
                </label>
                <input
                  type="tel"
                  required
                  maxLength={14}
                  value={phone}
                  onChange={(e) => {
                    setPhone(normalizeDigits(e.target.value));
                    setError(null);
                  }}
                  placeholder="01756447869"
                  className={`font-mono ${inputClass}`}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                  <Lock className="h-3.5 w-3.5 text-slate-400" />
                  <span>Google লগইন ইমেইল (অ্যাকাউন্টের সাথে যুক্ত)</span>
                </label>
                <input
                  type="email"
                  value={staffEmail}
                  disabled
                  className="w-full rounded-xl border border-slate-700/80 bg-slate-900/70 px-3 py-2 font-mono text-xs text-slate-400 cursor-not-allowed"
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Mail className="h-3.5 w-3.5 text-sky-400" />
                  <span>যোগাযোগের ইমেইল (ঐচ্ছিক)</span>
                </label>
                <input
                  type="email"
                  maxLength={160}
                  value={contactEmail}
                  onChange={(e) => {
                    setContactEmail(e.target.value);
                    setError(null);
                  }}
                  placeholder="অফিশিয়াল বা বিকল্প ইমেইল"
                  className={`font-mono ${inputClass}`}
                />
              </div>
            </div>
          </div>

          {/* Section 2: Personal & Family Info */}
          <div className="rounded-xl border border-emerald-400/20 bg-[#040d26]/55 p-3.5 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-300">
              ব্যক্তিগত ও পারিবারিক তথ্য (ঐচ্ছিক)
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Users className="h-3.5 w-3.5 text-emerald-400" />
                  <span>পিতার নাম</span>
                </label>
                <input
                  type="text"
                  maxLength={VALIDATION_RULES.NAME_MAX}
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  placeholder="পিতার পূর্ণ নাম"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Users className="h-3.5 w-3.5 text-emerald-400" />
                  <span>মাতার নাম</span>
                </label>
                <input
                  type="text"
                  maxLength={VALIDATION_RULES.NAME_MAX}
                  value={motherName}
                  onChange={(e) => setMotherName(e.target.value)}
                  placeholder="মাতার পূর্ণ নাম"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Calendar className="h-3.5 w-3.5 text-cyan-400" />
                  <span>জন্ম তারিখ</span>
                </label>
                <input
                  type="date"
                  value={dateOfBirth}
                  onChange={(e) => {
                    setDateOfBirth(e.target.value);
                    setError(null);
                  }}
                  className={`font-mono ${inputClass}`}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    <Droplets className="h-3.5 w-3.5 text-rose-400" />
                    <span>রক্তের গ্রুপ</span>
                  </label>
                  <select
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">নির্বাচন করুন</option>
                    {BLOOD_GROUPS.filter(Boolean).map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                    <Phone className="h-3.5 w-3.5 text-sky-400" />
                    <span>বিকল্প মোবাইল</span>
                  </label>
                  <input
                    type="tel"
                    maxLength={14}
                    value={altPhone}
                    onChange={(e) => {
                      setAltPhone(normalizeDigits(e.target.value));
                      setError(null);
                    }}
                    placeholder="01XXXXXXXXX"
                    className={`font-mono ${inputClass}`}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Office, Address & Bio */}
          <div className="rounded-xl border border-amber-400/20 bg-[#040d26]/55 p-3.5 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-wide text-amber-300">
              কার্যালয়, ঠিকানা ও পরিচিতি (ঐচ্ছিক)
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Building2 className="h-3.5 w-3.5 text-amber-400" />
                  <span>প্রতিষ্ঠান / ডিলারশিপ / ওয়ার্ড</span>
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={officeName}
                  onChange={(e) => setOfficeName(e.target.value)}
                  placeholder="যেমন: মেসার্স জনসেবা ট্রেডার্স / ওয়ার্ড ০১"
                  className={inputClass}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <MapPin className="h-3.5 w-3.5 text-amber-400" />
                  <span>কার্যালয় / স্থায়ী ঠিকানা</span>
                </label>
                <input
                  type="text"
                  maxLength={VALIDATION_RULES.LOCATION_MAX}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="যেমন: উপজেলা পরিষদ রোড, সদর"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-200">
                <FileText className="h-3.5 w-3.5 text-violet-300" />
                <span>সংক্ষিপ্ত পরিচিতি / নোট</span>
              </label>
              <textarea
                rows={2}
                maxLength={300}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="দায়িত্ব, ডিলার লাইসেন্স নম্বর বা সংক্ষিপ্ত তথ্য লিখুন..."
                className={`${inputClass} resize-none`}
              />
            </div>
          </div>

          {/* Sticky Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 border-t border-slate-700/70 pt-3.5">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-xl border border-slate-600/80 bg-slate-800/70 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700/80 cursor-pointer disabled:opacity-60"
            >
              বাতিল
            </button>
            <button
              type="submit"
              disabled={saving || uploadingPhoto}
              className="btn-3d-emerald inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'সংরক্ষণ হচ্ছে...' : 'সব তথ্য সংরক্ষণ করুন'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
