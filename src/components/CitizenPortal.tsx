import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CalendarDays,
  Camera,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Globe,
  Headphones,
  History,
  Home,
  Lock,
  LogOut,
  MapPin,
  Megaphone,
  Menu,
  Package,
  Phone,
  ShieldCheck,
  Star,
  Trash2,
  Unlock,
  UserCheck,
  UserRound,
  X,
  XCircle,
} from 'lucide-react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  VALIDATION_RULES,
  type AppNotification,
  type Beneficiary,
  type CitizenAccount,
  type DistributionRecord,
  type DistributionSchedule,
  type Product,
  type ProgramSettings,
} from '../types';
import {
  compressPortraitImage,
  formatCurrency,
  formatTimestamp,
  generateCardNumber,
  generateQrToken,
  normalizeDigits,
  normalizeEmail,
} from '../utils/helpers';
import { BrandMark } from './BrandMark';
import { DigitalIdCard } from './DigitalIdCard';
import { PWAInstallButton } from './PWAInstallButton';
import { useNotificationReadState } from '../hooks/useNotificationReadState';
import {
  getPushPermission,
  isPushSupported,
  requestPushPermission,
  sendPhoneOtp,
  triggerBrowserPush,
  verifyPhoneOtp,
} from '../services/gateway';
import {
  CitizenAvatarIllustration,
  DistributionBoothIllustration,
  FairPriceBasketIllustration,
  Product3DPackIllustration,
  SupportOfficerIllustration,
} from './SubAdmin3DIllustrations';

export type CitizenTab =
  | 'home'
  | 'profile'
  | 'card'
  | 'schedule'
  | 'products'
  | 'history'
  | 'notifications'
  | 'support';

interface CitizenPortalProps {
  userUid: string;
  userEmail: string;
  displayName: string;
  beneficiary: Beneficiary | null;
  citizenAccount?: CitizenAccount | null;
  settings: ProgramSettings;
  products: Product[];
  schedules: DistributionSchedule[];
  notifications: AppNotification[];
  distributions: DistributionRecord[];
  activeTab: CitizenTab;
  onTabChange: (tab: CitizenTab) => void;
  onLogout: () => void;
  isAdminPreview?: boolean;
  onExitPreview?: () => void;
}

export const CitizenPortal: React.FC<CitizenPortalProps> = ({
  userUid,
  userEmail,
  displayName,
  beneficiary,
  citizenAccount,
  settings,
  products,
  schedules,
  notifications,
  distributions,
  activeTab,
  onTabChange,
  onLogout,
  isAdminPreview = false,
  onExitPreview,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [lang, setLang] = useState<'bn' | 'en'>('bn');
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [demoApprovedPreview, setDemoApprovedPreview] = useState(isAdminPreview && !beneficiary);
  const [demoPhotoUrl, setDemoPhotoUrl] = useState<string>('');

  // 5-Field NID Registration + Optional Ward/Center, Nominee & Photo State
  const [name, setName] = useState(beneficiary?.name || citizenAccount?.nidName || displayName || '');
  const [fatherName, setFatherName] = useState(beneficiary?.fatherName || '');
  const [motherName, setMotherName] = useState(beneficiary?.motherName || '');
  const [nidNumber, setNidNumber] = useState(beneficiary?.nidNumber || citizenAccount?.nidNumber || '');
  const [phone, setPhone] = useState(beneficiary?.phone || citizenAccount?.phone || '');
  const [phoneVerified, setPhoneVerified] = useState(Boolean(beneficiary?.phoneVerified));
  const [ward, setWard] = useState(beneficiary?.ward || '');
  const [center, setCenter] = useState(beneficiary?.center || '');
  const [nomineeName, setNomineeName] = useState(beneficiary?.nomineeName || '');
  const [nomineeRelation, setNomineeRelation] = useState(beneficiary?.nomineeRelation || '');
  const [nomineeNid, setNomineeNid] = useState(beneficiary?.nomineeNid || '');
  const [nomineePhone, setNomineePhone] = useState(beneficiary?.nomineePhone || '');
  const [photoUrl, setPhotoUrl] = useState(beneficiary?.photoUrl || '');
  const [photoSaving, setPhotoSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [isEditingRejected, setIsEditingRejected] = useState(false);
  const [isEditingNominee, setIsEditingNominee] = useState(false);
  const [nomineeSaving, setNomineeSaving] = useState(false);

  // OTP Verification State
  const [otpSentPhone, setOtpSentPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpPreviewHint, setOtpPreviewHint] = useState<string | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMessage, setOtpMessage] = useState<string | null>(null);

  // Web Push Notification Permission State
  const [pushPerm, setPushPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getPushPermission()
  );
  const seenPushNotifIdsRef = useRef<Set<string> | null>(null);

  const [deletingNotifId, setDeletingNotifId] = useState<string | null>(null);
  const [clearingAllNotifs, setClearingAllNotifs] = useState(false);
  const [confirmClearNotifs, setConfirmClearNotifs] = useState(false);

  const registerPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const profilePhotoInputRef = useRef<HTMLInputElement | null>(null);

  const t = (bn: string, en: string) => (lang === 'bn' ? bn : en);

  useEffect(() => {
    if (!beneficiary && citizenAccount) {
      setName((prev) => prev || citizenAccount.nidName || displayName || '');
      setNidNumber((prev) => prev || citizenAccount.nidNumber || '');
      setPhone((prev) => prev || citizenAccount.phone || '');
    }
  }, [beneficiary, citizenAccount, displayName]);

  const {
    visibleNotifications,
    unreadCount,
    isUnread,
    markAllAsRead,
    markOneAsRead,
    dismissOne,
    dismissMany,
    clearIds,
  } = useNotificationReadState(userEmail, notifications);

  useEffect(() => {
    if (activeTab === 'notifications') {
      markAllAsRead();
    }
  }, [activeTab, markAllAsRead]);

  // Trigger native browser push notification when a brand-new unread announcement/confirmation arrives
  useEffect(() => {
    if (!seenPushNotifIdsRef.current) {
      seenPushNotifIdsRef.current = new Set(visibleNotifications.map((n) => n.id));
      return;
    }
    const newOnes = visibleNotifications.filter((n) => !seenPushNotifIdsRef.current?.has(n.id));
    newOnes.forEach((n) => {
      seenPushNotifIdsRef.current?.add(n.id);
      if (pushPerm === 'granted') {
        void triggerBrowserPush(n.title, n.message);
      }
    });
  }, [visibleNotifications, pushPerm]);

  // Only used when Admin clicks "Preview Citizen Panel" and has no personal NID card yet
  const previewFallbackBeneficiary: Beneficiary | null = useMemo(() => {
    if (!isAdminPreview || beneficiary || !demoApprovedPreview) return beneficiary;
    return {
      id: '1234567890123',
      cardNumber: 'FP-2026-0123',
      qrToken: 'FPQR-PREVIEW-9981',
      name: displayName || 'মোঃ রাকিব হাসান',
      fatherName: 'মোঃ করিম উদ্দিন',
      motherName: 'ফাতেমা বেগম',
      nidNumber: '1234567890123',
      phone: '01712345678',
      ownerUid: userUid,
      ownerEmail: userEmail,
      photoUrl: demoPhotoUrl || undefined,
      status: 'approved',
      registeredBy: 'citizen',
    };
  }, [isAdminPreview, beneficiary, demoApprovedPreview, demoPhotoUrl, displayName, userUid, userEmail]);

  const effectiveBeneficiary = beneficiary || previewFallbackBeneficiary;

  const activeProducts = useMemo(
    () => products.filter((p) => p.isActive),
    [products]
  );

  const nextSchedule = useMemo(
    () => schedules.find((s) => !s.isLocked) || schedules[0] || null,
    [schedules]
  );

  const scheduleDateParts = useMemo(() => {
    if (!nextSchedule) return { day: '—', monthYear: 'নির্ধারিত নয়', dayName: '' };
    const [y, m, d] = nextSchedule.distributionDate.split('-');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mName = months[Math.max(0, Number(m) - 1)] || m;
    return {
      day: d || nextSchedule.distributionDate,
      monthYear: `${mName} ${y}`,
      dayName: nextSchedule.dayName || '',
    };
  }, [nextSchedule]);

  const navigateTo = (tab: CitizenTab) => {
    onTabChange(tab);
    setSidebarOpen(false);
    setNotifMenuOpen(false);
  };

  const showToast = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => setFeedbackMsg(null), 4500);
  };

  const handleRegistrationPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    try {
      const compressed = await compressPortraitImage(file, 180);
      setPhotoUrl(compressed);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'ছবি আপলোড করতে সমস্যা হয়েছে।');
    }
  };

  const handleProfilePhotoUpdate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !effectiveBeneficiary) return;
    setPhotoSaving(true);
    setFormError(null);
    try {
      const compressed = await compressPortraitImage(file, 180);
      if (!beneficiary && isAdminPreview) {
        setDemoPhotoUrl(compressed);
        showToast('প্রিভিউ প্রোফাইল ছবি আপডেট করা হয়েছে।');
        setPhotoSaving(false);
        return;
      }
      if (!beneficiary) return;
      await updateDoc(doc(db, 'beneficiaries', beneficiary.nidNumber), {
        photoUrl: compressed,
        updatedAt: serverTimestamp(),
      });
      showToast('আপনার প্রোফাইল ও আইডি কার্ডের ছবি সফলভাবে আপডেট করা হয়েছে।');
    } catch (err) {
      if (err instanceof Error && !err.message.includes('Firestore')) {
        setFormError(err.message);
      } else {
        handleFirestoreError(
          err,
          OperationType.UPDATE,
          `beneficiaries/${effectiveBeneficiary.nidNumber}`
        );
      }
    } finally {
      setPhotoSaving(false);
    }
  };

  const validateFields = (checkNid: boolean): string | null => {
    const cleanName = name.trim();
    const cleanFather = fatherName.trim();
    const cleanMother = motherName.trim();
    const cleanNid = nidNumber.trim();
    const cleanPhone = phone.trim();

    if (cleanName.length < 2 || cleanName.length > VALIDATION_RULES.NAME_MAX) {
      return 'সঠিক পূর্ণ নাম লিখুন (২ থেকে ১০০ অক্ষর)।';
    }
    if (cleanFather.length < 2 || cleanFather.length > VALIDATION_RULES.NAME_MAX) {
      return 'সঠিক পিতার নাম লিখুন (২ থেকে ১০০ অক্ষর)।';
    }
    if (cleanMother.length < 2 || cleanMother.length > VALIDATION_RULES.NAME_MAX) {
      return 'সঠিক মাতার নাম লিখুন (২ থেকে ১০০ অক্ষর)।';
    }
    if (checkNid && !VALIDATION_RULES.NID_REGEX.test(cleanNid)) {
      return 'জাতীয় পরিচয়পত্র (NID) নম্বর ১০ থেকে ১৭ ডিজিটের শুধুমাত্র ইংরেজি সংখ্যা হতে হবে।';
    }
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      return 'সঠিক ১১ ডিজিটের বাংলাদেশি মোবাইল নম্বর দিন (যেমন: 01712345678)।';
    }
    if (nomineeName.trim().length > VALIDATION_RULES.NAME_MAX) {
      return `প্রতিনিধির নাম সর্বোচ্চ ${VALIDATION_RULES.NAME_MAX} অক্ষরের মধ্যে হতে হবে।`;
    }
    if (nomineeRelation.trim().length > VALIDATION_RULES.RELATION_MAX) {
      return `প্রতিনিধির সম্পর্ক সর্বোচ্চ ${VALIDATION_RULES.RELATION_MAX} অক্ষরের মধ্যে হতে হবে।`;
    }
    if (nomineeNid.trim() && !VALIDATION_RULES.NID_REGEX.test(nomineeNid.trim())) {
      return 'প্রতিনিধির NID নম্বর ১০ থেকে ১৭ ডিজিটের হতে হবে (অথবা ফাঁকা রাখুন)।';
    }
    if (nomineePhone.trim() && !VALIDATION_RULES.PHONE_REGEX.test(nomineePhone.trim())) {
      return 'প্রতিনিধির মোবাইল নম্বর 01 দিয়ে শুরু করে ১১ ডিজিটের হতে হবে।';
    }
    return null;
  };

  const handleRequestOtp = async () => {
    const cleanPhone = phone.trim();
    setFormError(null);
    setOtpMessage(null);
    if (!VALIDATION_RULES.PHONE_REGEX.test(cleanPhone)) {
      setFormError('OTP পাঠাতে আগে সঠিক ১১ ডিজিটের মোবাইল নম্বর লিখুন (01XXXXXXXXX)।');
      return;
    }
    setOtpBusy(true);
    const res = await sendPhoneOtp(cleanPhone);
    setOtpBusy(false);
    if (!res.ok) {
      setFormError(res.error || 'OTP পাঠানো যায়নি।');
      return;
    }
    setOtpSentPhone(cleanPhone);
    setOtpCode('');
    if (res.deliveryMode === 'preview' && res.previewOtp) {
      setOtpPreviewHint(res.previewOtp);
      setOtpMessage(`প্রিভিউ কোড: ${res.previewOtp} (লাইভ SMS গেটওয়ে সংযুক্ত হলে সরাসরি মোবাইলে যাবে)`);
    } else {
      setOtpPreviewHint(null);
      setOtpMessage('আপনার মোবাইলে ৬ ডিজিটের OTP পাঠানো হয়েছে।');
    }
  };

  const handleConfirmOtp = async () => {
    const cleanPhone = phone.trim();
    setFormError(null);
    if (!/^[0-9]{6}$/.test(otpCode.trim())) {
      setFormError('৬ ডিজিটের সঠিক OTP কোড লিখুন।');
      return;
    }
    setOtpBusy(true);
    const res = await verifyPhoneOtp(cleanPhone, otpCode.trim());
    setOtpBusy(false);
    if (!res.ok || !res.verified) {
      setFormError(res.error || 'OTP কোড মেলেনি।');
      return;
    }
    setPhoneVerified(true);
    setOtpSentPhone('');
    setOtpPreviewHint(null);
    setOtpCode('');
    setOtpMessage('মোবাইল নম্বর OTP দ্বারা সফলভাবে ভেরিফাই হয়েছে ✓');
  };

  const handleEnableBrowserPush = async () => {
    const next = await requestPushPermission();
    setPushPerm(next);
    if (next === 'granted') {
      showToast('ব্রাউজার পুশ নোটিফিকেশন সফলভাবে চালু হয়েছে।');
      void triggerBrowserPush(
        settings.brandName,
        'বিতরণের তারিখ, সময় ও পণ্য গ্রহণের রশিদ সরাসরি পুশ নোটিফিকেশনে পাবেন।'
      );
    }
  };

  const handleDeleteCitizenNotification = async (n: AppNotification) => {
    if (deletingNotifId) return;
    const isPersonalOwned =
      !isAdminPreview &&
      n.targetScope === 'user' &&
      normalizeEmail(n.targetEmail) === normalizeEmail(userEmail);

    setDeletingNotifId(n.id);
    try {
      if (isPersonalOwned) {
        await deleteDoc(doc(db, 'notifications', n.id));
        clearIds([n.id]);
      } else {
        dismissOne(n.id);
      }
      showToast('নোটিফিকেশনটি মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notifications/${n.id}`);
    } finally {
      setDeletingNotifId(null);
    }
  };

  const handleClearAllCitizenNotifications = async () => {
    if (visibleNotifications.length === 0 || clearingAllNotifs) return;
    setClearingAllNotifs(true);
    try {
      const myEmailNorm = normalizeEmail(userEmail);
      const personalIds = !isAdminPreview
        ? visibleNotifications
            .filter((n) => n.targetScope === 'user' && normalizeEmail(n.targetEmail) === myEmailNorm)
            .map((n) => n.id)
        : [];
      const broadcastIds = visibleNotifications
        .filter((n) => !personalIds.includes(n.id))
        .map((n) => n.id);

      for (let i = 0; i < personalIds.length; i += 400) {
        const chunk = personalIds.slice(i, i + 400);
        const batch = writeBatch(db);
        chunk.forEach((id) => {
          batch.delete(doc(db, 'notifications', id));
        });
        await batch.commit();
      }
      if (personalIds.length > 0) {
        clearIds(personalIds);
      }
      if (broadcastIds.length > 0) {
        dismissMany(broadcastIds);
      }
      setConfirmClearNotifs(false);
      setNotifMenuOpen(false);
      showToast('সকল নোটিফিকেশন মুছে ফেলা হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'notifications');
    } finally {
      setClearingAllNotifs(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const errMsg = validateFields(true);
    if (errMsg) {
      setFormError(errMsg);
      return;
    }

    const cleanNid = nidNumber.trim();
    const emailNormalized = normalizeEmail(userEmail);
    setSubmitting(true);

    try {
      const targetRef = doc(db, 'beneficiaries', cleanNid);
      const cleanWard = ward.trim();
      const cleanCenter = center.trim();
      const cleanNomName = nomineeName.trim();
      const cleanNomRel = nomineeRelation.trim();
      const cleanNomNid = nomineeNid.trim();
      const cleanNomPhone = nomineePhone.trim();

      await setDoc(targetRef, {
        cardNumber: generateCardNumber(cleanNid),
        qrToken: generateQrToken(cleanNid),
        name: name.trim(),
        fatherName: fatherName.trim(),
        motherName: motherName.trim(),
        nidNumber: cleanNid,
        phone: phone.trim(),
        phoneVerified,
        ownerUid: userUid,
        ownerEmail: emailNormalized,
        ...(cleanWard ? { ward: cleanWard } : {}),
        ...(cleanCenter ? { center: cleanCenter } : {}),
        ...(cleanNomName ? { nomineeName: cleanNomName } : {}),
        ...(cleanNomRel ? { nomineeRelation: cleanNomRel } : {}),
        ...(cleanNomNid ? { nomineeNid: cleanNomNid } : {}),
        ...(cleanNomPhone ? { nomineePhone: cleanNomPhone } : {}),
        ...(photoUrl ? { photoUrl } : {}),
        status: 'pending',
        registeredBy: 'citizen',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('আপনার নিবন্ধন আবেদন ওয়েটিং লিস্টে পাঠানো হয়েছে।');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('permission') || msg.includes('PERMISSION_DENIED')) {
        setFormError(
          'এই জাতীয় পরিচয়পত্র (NID) নম্বরটি ইতিমধ্যেই সিস্টেমে নিবন্ধিত রয়েছে অথবা তথ্য যাচাইয়ে সমস্যা হয়েছে। সাহায্যের জন্য অ্যাডমিনের সাথে যোগাযোগ করুন।'
        );
        setSubmitting(false);
        return;
      }
      handleFirestoreError(err, OperationType.CREATE, `beneficiaries/${cleanNid}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResubmitRejected = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!beneficiary) return;
    setFormError(null);
    const errMsg = validateFields(false);
    if (errMsg) {
      setFormError(errMsg);
      return;
    }

    setSubmitting(true);
    try {
      const cleanWard = ward.trim();
      const cleanCenter = center.trim();
      const cleanNomName = nomineeName.trim();
      const cleanNomRel = nomineeRelation.trim();
      const cleanNomNid = nomineeNid.trim();
      const cleanNomPhone = nomineePhone.trim();

      const basePayload = {
        name: name.trim(),
        fatherName: fatherName.trim(),
        motherName: motherName.trim(),
        phone: phone.trim(),
        phoneVerified,
        ward: cleanWard,
        center: cleanCenter,
        nomineeName: cleanNomName,
        nomineeRelation: cleanNomRel,
        nomineeNid: cleanNomNid,
        nomineePhone: cleanNomPhone,
        ...(photoUrl ? { photoUrl } : {}),
        status: 'pending' as const,
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      };

      try {
        await updateDoc(doc(db, 'beneficiaries', beneficiary.nidNumber), {
          ...basePayload,
          ...(beneficiary.correctionRequested
            ? { correctionRequested: false, correctionNote: '' }
            : {}),
        });
      } catch (updateErr) {
        const msg = updateErr instanceof Error ? updateErr.message : String(updateErr);
        if (beneficiary.correctionRequested && msg.includes('permission-denied')) {
          await updateDoc(doc(db, 'beneficiaries', beneficiary.nidNumber), basePayload);
        } else {
          throw updateErr;
        }
      }
      setIsEditingRejected(false);
      showToast('সংশোধিত তথ্য পুনরায় যাচাইয়ের জন্য পাঠানো হয়েছে।');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `beneficiaries/${beneficiary.nidNumber}`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCitizenNomineeAndLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!beneficiary) return;
    setFormError(null);
    if (nomineeName.trim().length > VALIDATION_RULES.NAME_MAX) {
      setFormError(`প্রতিনিধির নাম সর্বোচ্চ ${VALIDATION_RULES.NAME_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }
    if (nomineeRelation.trim().length > VALIDATION_RULES.RELATION_MAX) {
      setFormError(`প্রতিনিধির সম্পর্ক সর্বোচ্চ ${VALIDATION_RULES.RELATION_MAX} অক্ষরের মধ্যে হতে হবে।`);
      return;
    }
    if (nomineeNid.trim() && !VALIDATION_RULES.NID_REGEX.test(nomineeNid.trim())) {
      setFormError('প্রতিনিধির NID নম্বর ১০ থেকে ১৭ ডিজিটের হতে হবে।');
      return;
    }
    if (nomineePhone.trim() && !VALIDATION_RULES.PHONE_REGEX.test(nomineePhone.trim())) {
      setFormError('প্রতিনিধির মোবাইল নম্বর 01 দিয়ে শুরু করে ১১ ডিজিটের হতে হবে।');
      return;
    }

    setNomineeSaving(true);
    try {
      await updateDoc(doc(db, 'beneficiaries', beneficiary.nidNumber), {
        ward: ward.trim(),
        center: center.trim(),
        nomineeName: nomineeName.trim(),
        nomineeRelation: nomineeRelation.trim(),
        nomineeNid: nomineeNid.trim(),
        nomineePhone: nomineePhone.trim(),
        updatedAt: serverTimestamp(),
      });
      setIsEditingNominee(false);
      showToast('ওয়ার্ড, কেন্দ্র ও প্রতিনিধির তথ্য সফলভাবে আপডেট হয়েছে।');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `beneficiaries/${beneficiary.nidNumber}`);
    } finally {
      setNomineeSaving(false);
    }
  };

  const darkInput =
    'w-full min-h-[40px] rounded-xl border border-cyan-400/35 bg-[#06122E]/95 px-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none';

  const avatarStatus: 'approved' | 'pending' | 'rejected' | 'unregistered' =
    effectiveBeneficiary?.status || 'unregistered';

  const citizenDisplayName =
    effectiveBeneficiary?.name || displayName || userEmail.split('@')[0] || 'নাগরিক সদস্য';

  const statusPill = () => {
    if (!effectiveBeneficiary) {
      return {
        label: t('NID নিবন্ধন বাকি', 'Registration Needed'),
        cls: 'border border-cyan-400/50 bg-cyan-500/20 text-cyan-100',
      };
    }
    if (effectiveBeneficiary.status === 'approved') {
      return {
        label: t('সক্রিয় সদস্য', 'Active Member'),
        cls: 'btn-3d-emerald text-white',
      };
    }
    if (effectiveBeneficiary.status === 'pending') {
      return {
        label: t('যাচাইয়ের অপেক্ষায়', 'Waiting List'),
        cls: 'btn-3d-amber text-white',
      };
    }
    return {
      label: t('সংশোধন প্রয়োজন', 'Action Needed'),
      cls: 'border border-rose-400/50 bg-rose-500/25 text-rose-100',
    };
  };

  const currentPill = statusPill();

  const renderProfileAvatar = (sizeCls = 'h-16 w-16 md:h-[72px] md:w-[72px] xl:h-20 xl:w-20') => {
    if (effectiveBeneficiary?.photoUrl) {
      return (
        <div className="relative shrink-0">
          <div className={`${sizeCls} overflow-hidden rounded-full border-2 border-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.55)] bg-[#081A42]`}>
            <img
              src={effectiveBeneficiary.photoUrl}
              alt={effectiveBeneficiary.name}
              className="h-full w-full object-cover"
            />
          </div>
          <span
            className={`absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#06122F] text-white ${
              avatarStatus === 'approved'
                ? 'bg-emerald-500'
                : avatarStatus === 'pending'
                  ? 'bg-amber-500'
                  : 'bg-rose-500'
            }`}
          >
            <CheckCircle2 className="h-3 w-3" />
          </span>
        </div>
      );
    }
    return <CitizenAvatarIllustration className={sizeCls} status={avatarStatus} />;
  };

  const renderRegistrationCard = () => (
    <div className="glass-card-3d rounded-2xl p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cyan-400/20 pb-3">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-white">
            জাতীয় পরিচয়পত্র (NID) তথ্য দিয়ে নিবন্ধন করুন
          </h2>
          <p className="mt-0.5 text-xs text-cyan-100/80">
            ৫টি সঠিক তথ্য ও চাইলে ছবি যুক্ত করে জমা দিন। ছবি ছাড়াও নিবন্ধন করে পরে প্রোফাইল থেকে আপলোড করা যাবে।
          </p>
        </div>
      </div>

      <form onSubmit={handleRegisterSubmit} className="space-y-2.5">
        {citizenAccount && !beneficiary && (
          <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-2 text-xs text-emerald-100">
            আপনার NID নাম, NID নম্বর ও মোবাইল নম্বর স্বয়ংক্রিয়ভাবে যুক্ত হয়েছে। অনুগ্রহ করে পিতার ও মাতার নামসহ বাকি তথ্য পূরণ করে অনুমোদনের জন্য পাঠান।
          </div>
        )}
        {formError && (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/20 px-3.5 py-2 text-xs text-rose-100">
            {formError}
          </div>
        )}

        {/* Optional Portrait Photo Upload */}
        <div className="flex items-center gap-3 rounded-xl border border-cyan-400/25 bg-[#071535]/75 p-2.5">
          <div className="h-14 w-14 rounded-full overflow-hidden border-2 border-cyan-300/60 bg-[#0B2252] flex items-center justify-center shrink-0">
            {photoUrl ? (
              <img src={photoUrl} alt="প্রিভিউ" className="h-full w-full object-cover" />
            ) : (
              <UserRound className="h-7 w-7 text-cyan-300" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-bold text-white">
              প্রোফাইল ও আইডি কার্ডের ছবি (ঐচ্ছিক)
            </p>
            <p className="text-[11px] text-cyan-200/80">
              এখন ছবি দিতে পারেন অথবা পরে প্রোফাইল আপডেট থেকে যুক্ত করতে পারবেন।
            </p>
          </div>
          <input
            ref={registerPhotoInputRef}
            type="file"
            accept="image/*"
            onChange={handleRegistrationPhotoSelect}
            className="hidden"
          />
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => registerPhotoInputRef.current?.click()}
              className="btn-3d-blue inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>{photoUrl ? 'পরিবর্তন' : 'ছবি দিন'}</span>
            </button>
            {photoUrl && (
              <button
                type="button"
                onClick={() => setPhotoUrl('')}
                className="rounded-xl border border-rose-400/40 bg-rose-500/20 p-1.5 text-rose-200 hover:bg-rose-500/30 cursor-pointer"
                aria-label="ছবি সরান"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="nid-name" className="block text-xs font-semibold text-cyan-100 mb-1">
            ১. পূর্ণ নাম (NID অনুযায়ী)
          </label>
          <input
            id="nid-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="যেমন: মোঃ রাকিব হাসান"
            className={darkInput}
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor="nid-father" className="block text-xs font-semibold text-cyan-100 mb-1">
              ২. পিতার নাম
            </label>
            <input
              id="nid-father"
              type="text"
              required
              value={fatherName}
              onChange={(e) => setFatherName(e.target.value)}
              placeholder="পিতার পূর্ণ নাম"
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="nid-mother" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৩. মাতার নাম
            </label>
            <input
              id="nid-mother"
              type="text"
              required
              value={motherName}
              onChange={(e) => setMotherName(e.target.value)}
              placeholder="মাতার পূর্ণ নাম"
              className={darkInput}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor="nid-number" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৪. ন্যাশনাল আইডি (NID) নম্বর
            </label>
            <input
              id="nid-number"
              type="text"
              inputMode="numeric"
              required
              value={nidNumber}
              onChange={(e) => setNidNumber(normalizeDigits(e.target.value).replace(/\D/g, ''))}
              placeholder="১০, ১৩ বা ১৭ ডিজিটের নম্বর"
              className={`${darkInput} font-mono`}
            />
          </div>

          <div>
            <label htmlFor="nid-phone" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৫. মোবাইল নম্বর {phoneVerified && <span className="text-emerald-300">(OTP ভেরিফাইড ✓)</span>}
            </label>
            <div className="flex gap-1.5">
              <input
                id="nid-phone"
                type="tel"
                inputMode="numeric"
                required
                maxLength={11}
                value={phone}
                onChange={(e) => {
                  const next = normalizeDigits(e.target.value).replace(/\D/g, '');
                  setPhone(next);
                  if (next !== phone) {
                    setPhoneVerified(false);
                    setOtpMessage(null);
                  }
                }}
                placeholder="01XXXXXXXXX"
                className={`${darkInput} font-mono flex-1`}
              />
              <button
                type="button"
                disabled={otpBusy || !VALIDATION_RULES.PHONE_REGEX.test(phone.trim())}
                onClick={handleRequestOtp}
                className="btn-3d-blue shrink-0 rounded-xl px-3 text-[11px] font-bold text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {otpBusy ? '...' : phoneVerified ? 'পুনরায় OTP' : 'OTP পাঠান'}
              </button>
            </div>
            {otpSentPhone === phone.trim() && !phoneVerified && (
              <div className="mt-2 flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="৬ ডিজিট OTP"
                  className={`${darkInput} font-mono flex-1`}
                />
                <button
                  type="button"
                  disabled={otpBusy}
                  onClick={handleConfirmOtp}
                  className="btn-3d-emerald shrink-0 rounded-xl px-3 py-2 text-[11px] font-bold text-white cursor-pointer"
                >
                  যাচাই
                </button>
              </div>
            )}
            {(otpMessage || otpPreviewHint) && (
              <p className="mt-1 text-[11px] text-emerald-300">
                {otpMessage || `প্রিভিউ কোড: ${otpPreviewHint}`}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label htmlFor="nid-ward" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৬. ওয়ার্ড নম্বর / এলাকা (ঐচ্ছিক)
            </label>
            <input
              id="nid-ward"
              type="text"
              maxLength={VALIDATION_RULES.WARD_MAX}
              value={ward}
              onChange={(e) => setWard(e.target.value)}
              placeholder="যেমন: ওয়ার্ড ০৪"
              className={darkInput}
            />
          </div>

          <div>
            <label htmlFor="nid-center" className="block text-xs font-semibold text-cyan-100 mb-1">
              ৭. বিতরণ কেন্দ্র (ঐচ্ছিক)
            </label>
            <input
              id="nid-center"
              type="text"
              maxLength={VALIDATION_RULES.CENTER_MAX}
              value={center}
              onChange={(e) => setCenter(e.target.value)}
              placeholder="যেমন: সরকারি প্রাথমিক বিদ্যালয়"
              className={darkInput}
            />
          </div>
        </div>

        {/* Optional Nominee (প্রতিনিধি) Inputs */}
        <div className="rounded-xl border border-indigo-400/30 bg-[#08173C]/70 p-3 space-y-2">
          <p className="text-[11px] font-bold text-indigo-200">
            ৮. মনোনীত প্রতিনিধি / নমিনি (ঐচ্ছিক — আপনি না থাকলে যিনি পণ্য গ্রহণ করবেন)
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              maxLength={VALIDATION_RULES.NAME_MAX}
              value={nomineeName}
              onChange={(e) => setNomineeName(e.target.value)}
              placeholder="প্রতিনিধির নাম"
              className={darkInput}
            />
            <input
              type="text"
              maxLength={VALIDATION_RULES.RELATION_MAX}
              value={nomineeRelation}
              onChange={(e) => setNomineeRelation(e.target.value)}
              placeholder="সম্পর্ক (যেমন: স্ত্রী / পুত্র)"
              className={darkInput}
            />
            <input
              type="text"
              inputMode="numeric"
              maxLength={17}
              value={nomineeNid}
              onChange={(e) => setNomineeNid(e.target.value.replace(/\D/g, ''))}
              placeholder="প্রতিনিধির NID (১০-১৭ ডিজিট)"
              className={`${darkInput} font-mono`}
            />
            <input
              type="tel"
              inputMode="numeric"
              maxLength={11}
              value={nomineePhone}
              onChange={(e) => setNomineePhone(e.target.value.replace(/\D/g, ''))}
              placeholder="প্রতিনিধির ফোন (01XXXXXXXXX)"
              className={`${darkInput} font-mono`}
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="btn-3d-emerald w-full min-h-[42px] rounded-xl px-5 py-2 text-sm font-bold text-white disabled:opacity-60 transition-transform active:translate-y-0.5 cursor-pointer"
        >
          {submitting ? 'আবেদন জমা হচ্ছে...' : 'তথ্য জমা দিন ও অনুমোদনের জন্য পাঠান'}
        </button>
      </form>
    </div>
  );

  return (
    <div className="admin-canvas-bg min-h-screen md:h-screen md:overflow-hidden text-slate-100 flex flex-col md:flex-row pb-14 md:pb-0">
      {/* Hidden input for updating profile photo anywhere */}
      <input
        ref={profilePhotoInputRef}
        type="file"
        accept="image/*"
        onChange={handleProfilePhotoUpdate}
        className="hidden"
      />

      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar (Tablet + Desktop Fixed Height, Mobile Slide-out) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-56 xl:w-60 flex-col justify-between border-r border-cyan-400/25 bg-gradient-to-b from-[#081945] via-[#06112E] to-[#040B20] transition-transform duration-200 md:static md:h-screen md:translate-x-0 shrink-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex flex-col min-h-0">
          {/* Brand Header */}
          <div className="flex items-center justify-between gap-2 border-b border-cyan-400/20 px-3.5 py-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-9 w-12 items-center justify-center rounded-xl bg-white p-1 border border-cyan-300/60 shadow-[0_0_18px_rgba(34,211,238,0.45)] shrink-0">
                <BrandMark className="h-full w-full" variant="cart" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs xl:text-sm font-bold tracking-tight text-white">
                  {settings.brandName}
                </p>
                <p className="truncate text-[9.5px] font-medium text-emerald-300">
                  {settings.brandSubtitle || 'সবার জন্য সাশ্রয়ী পণ্য'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 md:hidden cursor-pointer"
              aria-label="মেনু বন্ধ করুন"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Citizen Navigation */}
          <nav className="space-y-0.5 px-2.5 py-2 text-xs">
            {[
              { id: 'home' as const, label: t('হোম', 'Home'), icon: Home },
              { id: 'profile' as const, label: t('আমার প্রোফাইল', 'My Profile'), icon: UserRound },
              { id: 'card' as const, label: t('আমার আইডি কার্ড', 'My ID Card'), icon: CreditCard },
              { id: 'schedule' as const, label: t('বিতরণ সময়সূচি', 'Distribution Schedule'), icon: CalendarDays },
              { id: 'products' as const, label: t('যোগ্য পণ্য তালিকা', 'Eligible Products'), icon: Package },
              { id: 'history' as const, label: t('আমার ইতিহাস', 'My History'), icon: History },
              {
                id: 'notifications' as const,
                label: t('নোটিফিকেশন', 'Notifications'),
                icon: Bell,
                badge: unreadCount,
              },
              { id: 'support' as const, label: t('সহায়তা ও সাপোর্ট', 'Help & Support'), icon: Headphones },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 font-medium transition-all cursor-pointer ${
                    isActive
                      ? 'btn-3d-blue font-semibold text-white'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-white' : 'text-cyan-300'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="rounded-full bg-gradient-to-r from-red-500 to-rose-600 px-1.5 py-0.5 font-mono text-[9px] font-bold text-white shadow-sm tabular-nums">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom FairPrice Promo Card + Install App + Logout */}
        <div className="border-t border-cyan-400/20 p-2 space-y-1.5">
          <div className="glass-card-emerald rounded-xl p-2 text-center space-y-0.5">
            <p className="text-[10.5px] font-bold text-emerald-300">
              ন্যায্য মূল্যে <span className="text-amber-300">সুন্দর জীবন</span>
            </p>
            <FairPriceBasketIllustration className="mx-auto h-10 w-20" />
          </div>

          <PWAInstallButton variant="glow" />

          <button
            type="button"
            onClick={onLogout}
            className="flex w-full min-h-[30px] items-center justify-center gap-1.5 rounded-xl border border-rose-400/40 bg-gradient-to-r from-[#211338] to-[#101836] px-3 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-950/50 transition-colors cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5 text-rose-400" />
            <span>{t('লগআউট', 'Logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 md:h-screen md:overflow-hidden">
        {/* Top Header */}
        <header className="sticky top-0 z-30 border-b border-cyan-400/25 bg-gradient-to-r from-[#07153A]/95 via-[#0A1F4D]/95 to-[#061436]/95 backdrop-blur-xl shrink-0">
          <div className="flex h-11 items-center justify-between gap-2.5 px-3 md:px-4">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-cyan-400/30 bg-[#0D1E45] text-slate-200 hover:bg-sky-900/50 md:hidden shrink-0 cursor-pointer"
                aria-label="মেনু খুলুন"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="hidden sm:flex h-8 w-8 items-center justify-center rounded-xl border border-amber-300/45 bg-gradient-to-br from-amber-400/25 via-orange-400/20 to-blue-500/30 shadow-[0_0_14px_rgba(251,191,36,0.35)] shrink-0"
                  aria-hidden="true"
                >
                  <svg viewBox="0 0 36 36" className="h-5 w-5 drop-shadow-[0_2px_4px_rgba(0,0,0,0.45)]">
                    <defs>
                      <linearGradient id="citizenWaveGold" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stopColor="#FDE68A" />
                        <stop offset="55%" stopColor="#F59E0B" />
                        <stop offset="100%" stopColor="#D97706" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M11 19V9.8a1.9 1.9 0 0 1 3.8 0V16l.8-8.2a1.9 1.9 0 0 1 3.8.3L18.7 16l1.7-7.1a1.9 1.9 0 0 1 3.7.9L22.5 17l2.5-4.3a1.9 1.9 0 0 1 3.3 1.9l-4 7.7a7.8 7.8 0 0 1-14.2-3.4l-.8-4.5a1.8 1.8 0 0 1 1.7-2.2z"
                      fill="url(#citizenWaveGold)"
                      stroke="#FEF3C7"
                      strokeWidth="0.9"
                      strokeLinejoin="round"
                    />
                    <path d="M5 10c1-2.5 2.5-4 4.5-4.8" stroke="#38BDF8" strokeWidth="1.8" strokeLinecap="round" fill="none" />
                    <path d="M27.5 6.5c1.6 1 2.7 2.4 3.3 4.2" stroke="#34D399" strokeWidth="1.8" strokeLinecap="round" fill="none" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs sm:text-sm font-bold text-white">
                    {t('স্বাগতম,', 'Welcome Back,')} {citizenDisplayName}!
                  </p>
                  <p className="hidden sm:block truncate text-[10px] text-cyan-200/80">
                    {t('স্মার্ট নাগরিক পোর্টাল', 'Smart Citizen')} · {settings.brandName} · {userEmail}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {isAdminPreview && !beneficiary && (
                <button
                  type="button"
                  onClick={() => setDemoApprovedPreview((v) => !v)}
                  className="hidden sm:inline-flex h-7 items-center gap-1 rounded-xl border border-cyan-400/45 bg-cyan-500/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-cyan-100 hover:bg-cyan-500/25 whitespace-nowrap cursor-pointer"
                >
                  <span>{demoApprovedPreview ? 'নিবন্ধন ফরম দেখুন' : 'অনুমোদিত ড্যাশবোর্ড দেখুন'}</span>
                </button>
              )}

              {isAdminPreview && onExitPreview && (
                <button
                  type="button"
                  onClick={onExitPreview}
                  className="inline-flex h-7 items-center gap-1 rounded-xl border border-amber-400/50 bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/30 whitespace-nowrap cursor-pointer"
                >
                  <ArrowLeft className="h-3 w-3" />
                  <span>অ্যাডমিন</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateTo(effectiveBeneficiary ? 'card' : 'home')}
                className={`hidden md:inline-flex h-7 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap cursor-pointer ${currentPill.cls}`}
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>{currentPill.label}</span>
              </button>

              {/* Notification Bell */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    const next = !notifMenuOpen;
                    setNotifMenuOpen(next);
                    if (next) markAllAsRead();
                  }}
                  className="relative flex h-7 w-7 items-center justify-center rounded-xl border border-cyan-400/35 bg-[#0D1D48] text-slate-200 hover:bg-sky-900/50 cursor-pointer"
                  aria-label="নোটিফিকেশন"
                >
                  <Bell className="h-3.5 w-3.5 text-cyan-300" />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-gradient-to-r from-red-500 to-rose-600 px-1 font-mono text-[8.5px] font-bold text-white shadow-md">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>

                {notifMenuOpen && (
                  <div className="glass-card-3d absolute right-0 mt-2 w-80 rounded-2xl p-3.5 shadow-2xl z-50">
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-700/60">
                      <span className="text-xs font-bold text-white">সাম্প্রতিক নোটিফিকেশন</span>
                      <div className="flex items-center gap-2">
                        {visibleNotifications.length > 0 && (
                          <button
                            type="button"
                            disabled={clearingAllNotifs}
                            onClick={handleClearAllCitizenNotifications}
                            className="text-[11px] font-semibold text-rose-300 hover:text-rose-200 hover:underline cursor-pointer"
                          >
                            {clearingAllNotifs ? 'মুছছে...' : 'সব মুছুন'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            markAllAsRead();
                            setNotifMenuOpen(false);
                            navigateTo('notifications');
                          }}
                          className="text-xs text-cyan-300 hover:underline cursor-pointer"
                        >
                          সব দেখুন
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 max-h-60 overflow-y-auto divide-y divide-slate-800">
                      {visibleNotifications.length === 0 ? (
                        <p className="py-4 text-center text-xs text-slate-400">
                          কোনো নোটিফিকেশন নেই
                        </p>
                      ) : (
                        visibleNotifications.slice(0, 5).map((n) => {
                          const unread = isUnread(n.id);
                          return (
                            <div
                              key={n.id}
                              className="flex items-start gap-1.5 py-2 hover:bg-white/5 rounded-lg px-1.5 transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  markOneAsRead(n.id);
                                  setNotifMenuOpen(false);
                                  navigateTo('notifications');
                                }}
                                className="flex-1 min-w-0 text-left text-xs cursor-pointer"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <p className="font-semibold text-white truncate">{n.title}</p>
                                  {unread && <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />}
                                </div>
                                <p className="text-slate-300 line-clamp-2 mt-0.5">{n.message}</p>
                                <p className="mt-1 font-mono text-[10px] text-slate-500">
                                  {formatTimestamp(n.createdAt)}
                                </p>
                              </button>
                              <button
                                type="button"
                                disabled={deletingNotifId === n.id}
                                onClick={() => handleDeleteCitizenNotification(n)}
                                title="নোটিফিকেশন মুছুন"
                                aria-label="নোটিফিকেশন মুছুন"
                                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-400/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Language Selector */}
              <button
                type="button"
                onClick={() => setLang((l) => (l === 'bn' ? 'en' : 'bn'))}
                className="inline-flex h-7 items-center gap-1 rounded-xl border border-cyan-400/35 bg-[#0D1D48] px-2 py-0.5 text-[11px] font-semibold text-slate-100 hover:bg-sky-900/50 whitespace-nowrap cursor-pointer"
              >
                <Globe className="h-3 w-3 text-cyan-300" />
                <span>{lang === 'bn' ? 'বাংলা' : 'EN'}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Feedback Banner */}
        {feedbackMsg && (
          <div className="mx-3 mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-emerald-400/45 bg-gradient-to-r from-emerald-500/25 to-cyan-500/20 px-3.5 py-1.5 text-xs font-medium text-emerald-100 shrink-0">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedbackMsg(null)}
              className="text-emerald-200 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Account Suspended Notice Banner */}
        {effectiveBeneficiary?.isSuspended && (
          <div className="mx-3 mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-rose-400/55 bg-rose-950/75 px-3.5 py-2 text-xs text-rose-100 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <XCircle className="h-4 w-4 text-rose-300 shrink-0" />
              <span className="truncate">
                <strong>অ্যাকাউন্ট সাময়িকভাবে স্থগিত:</strong>{' '}
                {effectiveBeneficiary.suspensionReason || 'বিস্তারিত জানতে স্থানীয় কর্তৃপক্ষের সাথে যোগাযোগ করুন।'}
              </span>
            </div>
          </div>
        )}

        {/* Information Correction Requested Banner */}
        {effectiveBeneficiary?.correctionRequested && (
          <div className="mx-3 mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/55 bg-amber-950/70 px-3.5 py-2 text-xs text-amber-100 shrink-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Clock className="h-4 w-4 text-amber-300 shrink-0" />
              <span>
                <strong>তথ্য সংশোধনের অনুরোধ:</strong>{' '}
                {effectiveBeneficiary.correctionNote || 'আপনার প্রোফাইল তথ্য যাচাই করে পুনরায় জমা দিন।'}
              </span>
            </div>
            {beneficiary && (
              <button
                type="button"
                onClick={() => {
                  setName(beneficiary.name);
                  setFatherName(beneficiary.fatherName);
                  setMotherName(beneficiary.motherName);
                  setPhone(beneficiary.phone);
                  setPhoneVerified(Boolean(beneficiary.phoneVerified));
                  setWard(beneficiary.ward || '');
                  setCenter(beneficiary.center || '');
                  setNomineeName(beneficiary.nomineeName || '');
                  setNomineeRelation(beneficiary.nomineeRelation || '');
                  setNomineeNid(beneficiary.nomineeNid || '');
                  setNomineePhone(beneficiary.nomineePhone || '');
                  setPhotoUrl(beneficiary.photoUrl || '');
                  setIsEditingRejected(true);
                  navigateTo('profile');
                }}
                className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400 cursor-pointer shrink-0"
              >
                তথ্য সংশোধন করুন
              </button>
            )}
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-h-0 p-2.5 md:p-3 flex flex-col md:overflow-hidden">
          {/* ========================================================== */}
          {/* HOME TAB (Unregistered Registration Flow)                  */}
          {/* ========================================================== */}
          {activeTab === 'home' && !effectiveBeneficiary && (
            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-start md:overflow-y-auto">
              <div className="md:col-span-7">{renderRegistrationCard()}</div>
              <div className="md:col-span-5 space-y-2.5">
                <div className="glass-card-cyan rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CalendarDays className="h-4 w-4 text-cyan-300" />
                      <h3 className="text-sm font-bold text-white">পরবর্তী বিতরণ সময়সূচি</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo('schedule')}
                      className="text-[11px] font-semibold text-cyan-300 hover:underline cursor-pointer"
                    >
                      বিস্তারিত →
                    </button>
                  </div>
                  {nextSchedule ? (
                    <div className="flex items-center gap-3 rounded-xl border border-cyan-400/25 bg-[#071535]/80 p-2.5">
                      <div className="rounded-xl bg-gradient-to-b from-blue-600 to-cyan-600 px-3 py-2 text-center text-white shrink-0">
                        <p className="font-mono text-lg font-extrabold leading-none tabular-nums">
                          {scheduleDateParts.day}
                        </p>
                        <p className="mt-1 text-[10px] font-semibold">{scheduleDateParts.monthYear}</p>
                      </div>
                      <div className="min-w-0 text-xs space-y-0.5">
                        <p className="font-bold text-white truncate">{nextSchedule.title}</p>
                        <p className="text-slate-300 truncate">{nextSchedule.timeRange}</p>
                        <p className="text-cyan-200 truncate">
                          {[
                            nextSchedule.ward ? `ওয়ার্ড: ${nextSchedule.ward}` : '',
                            nextSchedule.center ? `কেন্দ্র: ${nextSchedule.center}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || nextSchedule.location}
                        </p>
                        <p className="font-mono font-bold text-amber-300 tabular-nums">
                          মোট: {formatCurrency(nextSchedule.totalPrice)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-300">এখনো কোনো সময়সূচি ঘোষণা করা হয়নি।</p>
                  )}
                </div>

                <div className="glass-card-emerald rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Package className="h-4 w-4 text-emerald-300" />
                      <h3 className="text-sm font-bold text-white">ন্যায্য মূল্যের পণ্য</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo('products')}
                      className="text-[11px] font-semibold text-emerald-300 hover:underline cursor-pointer"
                    >
                      সব দেখুন →
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {activeProducts.slice(0, 4).map((p, idx) => (
                      <div
                        key={p.id}
                        className="flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-[#071936]/80 p-2"
                      >
                        <Product3DPackIllustration name={p.name} index={idx} />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-white">{p.name}</p>
                          <p className="font-mono text-[11px] font-bold text-emerald-300 tabular-nums">
                            {formatCurrency(p.fairPrice)}/{p.unit}
                          </p>
                        </div>
                      </div>
                    ))}
                    {activeProducts.length === 0 && (
                      <p className="col-span-2 text-xs text-slate-300">কোনো সক্রিয় পণ্য যুক্ত নেই।</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* HOME TAB (Single-Screen Tablet & Desktop Cockpit)          */}
          {/* ========================================================== */}
          {activeTab === 'home' && effectiveBeneficiary && (
            <div className="flex-1 min-h-0 flex flex-col gap-2">
              <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-rows-[minmax(0,1.06fr)_minmax(0,0.96fr)_minmax(0,0.92fr)] gap-2">
                {/* ROW 1: Citizen Profile Card | Live Unclipped ID Card | Recent Notifications */}
                <div className="grid grid-cols-1 md:grid-cols-[3.7fr_4.6fr_3.7fr] gap-2 min-h-0">
                  {/* Col 1: Citizen Profile Card with Photo Upload/Update */}
                  <div className="glass-card-cyan rounded-2xl p-2.5 flex items-center gap-2 min-h-0 overflow-hidden">
                    <div className="flex flex-col items-center gap-1 shrink-0">
                      {renderProfileAvatar()}
                      <button
                        type="button"
                        disabled={photoSaving}
                        onClick={() => profilePhotoInputRef.current?.click()}
                        className="inline-flex items-center gap-1 rounded-full border border-cyan-300/45 bg-cyan-500/20 px-2 py-0.5 text-[9.5px] font-semibold text-cyan-100 hover:bg-cyan-500/35 cursor-pointer"
                      >
                        <Camera className="h-2.5 w-2.5" />
                        <span>{photoSaving ? 'আপলোড...' : effectiveBeneficiary.photoUrl ? 'ছবি বদলান' : 'ছবি দিন'}</span>
                      </button>
                    </div>

                    <div className="flex-1 min-w-0 space-y-0.5">
                      <p className="truncate text-sm font-bold text-white">
                        {effectiveBeneficiary.name}
                      </p>
                      <div className="space-y-0.5 text-[10.5px] text-slate-200 leading-snug">
                        <p className="truncate">
                          <span className="text-cyan-300/90">পিতা:</span> {effectiveBeneficiary.fatherName}
                        </p>
                        <p className="truncate">
                          <span className="text-cyan-300/90">মাতা:</span> {effectiveBeneficiary.motherName}
                        </p>
                        <p className="truncate font-mono tabular-nums">
                          <span className="text-cyan-300/90 font-sans">NID:</span> {effectiveBeneficiary.nidNumber}
                        </p>
                        <p className="truncate font-mono tabular-nums">
                          <span className="text-cyan-300/90 font-sans">ফোন:</span> {effectiveBeneficiary.phone}
                        </p>
                      </div>
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => navigateTo('profile')}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold cursor-pointer ${currentPill.cls}`}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>
                            {effectiveBeneficiary.status === 'approved'
                              ? t('যাচাইকৃত সদস্য', 'Verified User')
                              : effectiveBeneficiary.status === 'pending'
                                ? t('অপেক্ষমান তালিকা', 'Waiting Approval')
                                : t('সংশোধন করুন', 'Fix & Resubmit')}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Col 2: My ID Card Showcase (ZERO CLIPPING) */}
                  <div className="glass-card-violet rounded-2xl p-2 flex flex-col justify-between min-h-0 overflow-hidden">
                    {effectiveBeneficiary.status === 'approved' ? (
                      <>
                        <div className="flex-1 min-h-0 flex items-center justify-center">
                          <DigitalIdCard
                            beneficiary={effectiveBeneficiary}
                            settings={settings}
                            showPrintButton={false}
                            compact
                          />
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => navigateTo('card')}
                            className="flex-1 rounded-lg bg-gradient-to-r from-blue-700 to-indigo-700 hover:brightness-110 px-2 py-1 text-[10px] font-bold text-white transition-all cursor-pointer truncate"
                          >
                            {t('আপনার স্মার্ট কার্ড', 'Your ID Card')}
                          </button>
                          <button
                            type="button"
                            onClick={() => window.print()}
                            className="btn-3d-emerald inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-bold text-white shrink-0 cursor-pointer"
                          >
                            <Download className="h-3 w-3" />
                            <span>{t('ডাউনলোড / প্রিন্ট', 'Print ID')}</span>
                          </button>
                        </div>
                      </>
                    ) : effectiveBeneficiary.status === 'pending' ? (
                      <div className="flex h-full flex-col justify-between p-1.5">
                        <div className="flex items-start gap-2.5">
                          <div className="orb-3d-amber flex h-8 w-8 items-center justify-center rounded-xl text-white shrink-0">
                            <Clock className="h-4 w-4" />
                          </div>
                          <div>
                            <h3 className="text-xs font-bold text-white">
                              আবেদনটি অপেক্ষমান তালিকায় রয়েছে
                            </h3>
                            <p className="mt-0.5 text-[10.5px] text-amber-100/85 line-clamp-3">
                              অ্যাডমিন বা সাব-অ্যাডমিন অনুমোদন করার সাথে সাথেই এখানে আপনার ছবিসহ QR স্মার্ট আইডি কার্ড চালু হবে।
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateTo('profile')}
                          className="w-full rounded-xl border border-amber-400/40 bg-amber-500/20 py-1 text-xs font-bold text-amber-100 hover:bg-amber-500/30 cursor-pointer"
                        >
                          প্রোফাইল ও ছবি দেখুন
                        </button>
                      </div>
                    ) : (
                      <div className="flex h-full flex-col justify-between p-1.5">
                        <div className="flex items-start gap-2.5">
                          <div className="orb-3d-rose flex h-8 w-8 items-center justify-center rounded-xl text-white shrink-0">
                            <XCircle className="h-4 w-4" />
                          </div>
                          <div>
                            <h3 className="text-xs font-bold text-white">আবেদন বাতিল হয়েছে</h3>
                            <p className="mt-0.5 text-[10.5px] text-rose-100/90 line-clamp-3">
                              কারণ: {effectiveBeneficiary.rejectionReason || 'তথ্যে অসঙ্গতি রয়েছে।'}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setIsEditingRejected(true);
                            navigateTo('profile');
                          }}
                          className="w-full rounded-xl border border-rose-400/50 bg-rose-500/25 py-1 text-xs font-bold text-white hover:bg-rose-500/35 cursor-pointer"
                        >
                          তথ্য সংশোধন করুন
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Col 3: Recent Notifications (3 Colored 3D Orbs) */}
                  <div className="glass-card-3d rounded-2xl p-2.5 flex flex-col min-h-0 overflow-hidden">
                    <div className="flex items-center justify-between gap-2 pb-1 border-b border-cyan-400/20 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <Bell className="h-3.5 w-3.5 text-cyan-300" />
                        <h3 className="text-xs font-bold text-white">
                          {t('সাম্প্রতিক নোটিফিকেশন', 'Recent Notifications')}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('notifications')}
                        className="text-[10.5px] font-semibold text-cyan-300 hover:underline cursor-pointer"
                      >
                        {t('সব দেখুন →', 'View All →')}
                      </button>
                    </div>

                    <div className="mt-1.5 flex-1 min-h-0 flex flex-col justify-start gap-1 overflow-hidden">
                      {visibleNotifications.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-xs text-slate-400">
                          এখনো কোনো নোটিফিকেশন আসেনি
                        </div>
                      ) : (
                        visibleNotifications.slice(0, 3).map((n, idx) => {
                          const orbStyles = [
                            { cls: 'orb-3d-emerald', Icon: Megaphone },
                            { cls: 'orb-3d-blue', Icon: ShieldCheck },
                            { cls: 'orb-3d-amber', Icon: Star },
                          ];
                          const style = orbStyles[idx % orbStyles.length];
                          const Icon = style.Icon;
                          return (
                            <div
                              key={n.id}
                              className="flex w-full items-center gap-1.5 rounded-xl border border-white/10 bg-[#09173D]/75 px-2 py-1 hover:border-cyan-400/40 transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  markOneAsRead(n.id);
                                  navigateTo('notifications');
                                }}
                                className="flex flex-1 min-w-0 items-center gap-2 text-left cursor-pointer"
                              >
                                <div className={`${style.cls} flex h-6 w-6 items-center justify-center rounded-full text-white shrink-0`}>
                                  <Icon className="h-3 w-3" />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-1.5">
                                    <p className="truncate text-[10.5px] font-bold text-white">{n.title}</p>
                                    <span className="font-mono text-[8.5px] text-cyan-200/75 shrink-0 tabular-nums">
                                      {formatTimestamp(n.createdAt)}
                                    </span>
                                  </div>
                                  <p className="truncate text-[9.5px] text-slate-300">{n.message}</p>
                                </div>
                              </button>
                              <button
                                type="button"
                                disabled={deletingNotifId === n.id}
                                onClick={() => handleDeleteCitizenNotification(n)}
                                title="নোটিফিকেশন মুছুন"
                                aria-label="নোটিফিকেশন মুছুন"
                                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-rose-300/80 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-50 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>

                {/* ROW 2: Next Distribution Schedule (7 cols) | Eligible Products & Prices (5 cols) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 min-h-0">
                  {/* Next Distribution Schedule (Zero Button Clipping) */}
                  <div className="glass-card-3d md:col-span-7 rounded-2xl p-2.5 flex flex-col justify-between min-h-0">
                    <div className="flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <CalendarDays className="h-3.5 w-3.5 text-cyan-300" />
                        <h3 className="text-xs font-bold text-white">
                          {t('পরবর্তী বিতরণ সময়সূচি', 'Next Distribution Schedule')}
                        </h3>
                      </div>
                      {nextSchedule && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            nextSchedule.isLocked
                              ? 'border border-amber-400/45 bg-amber-500/20 text-amber-200'
                              : 'btn-3d-emerald text-white'
                          }`}
                        >
                          {nextSchedule.isLocked ? <Lock className="h-2.5 w-2.5" /> : <CheckCircle2 className="h-2.5 w-2.5" />}
                          <span>{nextSchedule.isLocked ? 'লক করা' : t('আসন্ন / চলমান', 'Upcoming')}</span>
                        </span>
                      )}
                    </div>

                    {nextSchedule ? (
                      <div className="mt-1 flex-1 min-h-0 flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className="btn-3d-blue rounded-xl border border-cyan-300/40 px-3 py-1.5 text-center shadow-lg shrink-0">
                            <p className="font-mono text-xl font-extrabold leading-none text-white tabular-nums">
                              {scheduleDateParts.day}
                            </p>
                            <p className="mt-0.5 text-[10px] font-semibold text-cyan-100">
                              {scheduleDateParts.monthYear}
                            </p>
                            {scheduleDateParts.dayName && (
                              <p className="text-[9px] text-amber-200">({scheduleDateParts.dayName})</p>
                            )}
                          </div>

                          <div className="min-w-0 space-y-0.5 text-[10.5px]">
                            <p className="truncate font-bold text-white text-xs">{nextSchedule.title}</p>
                            <p className="truncate text-slate-200">
                              <span className="text-cyan-300">সময়:</span> {nextSchedule.timeRange}
                            </p>
                            <p className="truncate text-slate-200">
                              <span className="text-cyan-300">স্থান:</span>{' '}
                              {[
                                nextSchedule.ward ? `ওয়ার্ড: ${nextSchedule.ward}` : '',
                                nextSchedule.center ? `কেন্দ্র: ${nextSchedule.center}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ') || nextSchedule.location}
                            </p>
                            <p className="truncate text-slate-200">
                              <span className="text-cyan-300">পণ্য:</span>{' '}
                              {nextSchedule.items.map((i) => i.name).join(', ') || 'নির্ধারিত প্যাকেজ'}
                            </p>
                            <p className="font-mono font-bold text-amber-300 tabular-nums">
                              মোট: {formatCurrency(nextSchedule.totalPrice)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-col items-end justify-center gap-1.5 shrink-0">
                          <DistributionBoothIllustration className="hidden sm:block h-16 w-28 xl:h-20 xl:w-36" />
                          <button
                            type="button"
                            onClick={() => navigateTo('schedule')}
                            className="btn-3d-emerald inline-flex items-center gap-1 rounded-full px-3 py-1 text-[10.5px] font-bold text-white whitespace-nowrap cursor-pointer"
                          >
                            <span>{t('বিস্তারিত দেখুন', 'View Details')}</span>
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
                        এখনো কোনো বিতরণ সময়সূচি ঘোষণা করা হয়নি।
                      </div>
                    )}
                  </div>

                  {/* Eligible Products & Prices */}
                  <div className="glass-card-emerald md:col-span-5 rounded-2xl p-2.5 flex flex-col justify-between min-h-0">
                    <div className="flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <Package className="h-3.5 w-3.5 text-emerald-300" />
                        <h3 className="text-xs font-bold text-white">
                          {t('যোগ্য পণ্য ও ন্যায্য মূল্য', 'Eligible Products & Prices')}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('products')}
                        className="text-[10.5px] font-semibold text-cyan-300 hover:underline cursor-pointer"
                      >
                        {t('সব দেখুন →', 'View All →')}
                      </button>
                    </div>

                    <div className="mt-1.5 flex-1 min-h-0 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {activeProducts.length === 0 ? (
                        <div className="col-span-4 flex flex-col items-center justify-center text-center text-xs text-slate-300 px-2">
                          <p>কোনো সক্রিয় পণ্য তালিকাভুক্ত নেই।</p>
                          <p className="text-[10px] text-cyan-200/75 mt-0.5">অ্যাডমিন প্যানেল থেকে পণ্য যোগ করলে এখানে দেখাবে।</p>
                        </div>
                      ) : (
                        activeProducts.slice(0, 4).map((p, idx) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => navigateTo('products')}
                            className="flex flex-col items-center justify-center rounded-xl border border-cyan-400/25 bg-gradient-to-b from-[#0E2458]/85 to-[#081538]/95 p-1.5 text-center hover:border-emerald-300/60 transition-colors cursor-pointer"
                          >
                            <Product3DPackIllustration name={p.name} index={idx} className="h-9 w-9 xl:h-11 xl:w-11" />
                            <p className="w-full truncate text-[10.5px] font-bold text-white mt-0.5">{p.name}</p>
                            <p className="font-mono text-[9.5px] font-semibold text-emerald-300 tabular-nums">
                              {formatCurrency(p.fairPrice)}/{p.unit}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {/* ROW 3: My Distribution History (7 cols) | Need Help? Support (5 cols) */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2 min-h-0">
                  {/* My Distribution History (Complete 4-Column Table) */}
                  <div className="glass-card-3d md:col-span-7 rounded-2xl p-2.5 flex flex-col min-h-0">
                    <div className="flex items-center justify-between gap-2 pb-1 border-b border-cyan-400/20 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <History className="h-3.5 w-3.5 text-cyan-300" />
                        <h3 className="text-xs font-bold text-white">
                          {t('আমার পণ্য গ্রহণের ইতিহাস', 'My Distribution History')}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('history')}
                        className="text-[10.5px] font-semibold text-cyan-300 hover:underline cursor-pointer"
                      >
                        {t('সব দেখুন →', 'View All →')}
                      </button>
                    </div>

                    <div className="mt-1 flex-1 min-h-0 overflow-x-auto overflow-y-auto">
                      <table className="w-full text-left text-[10.5px]">
                        <thead>
                          <tr className="text-cyan-200/85 border-b border-slate-700/60">
                            <th className="py-1 pr-2 font-semibold">তারিখ</th>
                            <th className="py-1 pr-2 font-semibold">কর্মসূচি / স্থান</th>
                            <th className="py-1 pr-2 font-semibold">মোট মূল্য</th>
                            <th className="py-1 text-right font-semibold">অবস্থা</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {distributions.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-3 text-center text-[11px] text-slate-300">
                                এখনো কোনো পণ্য গ্রহণ করেননি। নির্ধারিত দিনে QR কার্ড স্ক্যান করলে এখানে রেকর্ড যুক্ত হবে।
                              </td>
                            </tr>
                          ) : (
                            distributions.slice(0, 3).map((rec) => (
                              <tr key={rec.id} className="hover:bg-white/5">
                                <td className="py-1 pr-2 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                                  {rec.distributionDate}
                                </td>
                                <td className="py-1 pr-2 font-medium text-white truncate max-w-[160px]">
                                  {rec.scheduleTitle}
                                </td>
                                <td className="py-1 pr-2 font-mono text-amber-300 tabular-nums whitespace-nowrap">
                                  {formatCurrency(rec.totalPrice)}
                                </td>
                                <td className="py-1 text-right whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                                    <CheckCircle2 className="h-3 w-3" />
                                    <span>গৃহীত</span>
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Need Help? Support Card */}
                  <div className="glass-card-cyan md:col-span-5 rounded-2xl p-2.5 flex items-center justify-between gap-2.5 min-h-0">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <Headphones className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
                        <h3 className="text-xs font-bold text-white">
                          {t('সহায়তা প্রয়োজন?', 'Need Help?')}
                        </h3>
                      </div>
                      <p className="text-[10.5px] leading-snug text-slate-200 line-clamp-2">
                        কার্ড যাচাই, ছবি আপডেট, বা বিতরণ সময়সূচি সংক্রান্ত যেকোনো তথ্যের জন্য সহায়তা কেন্দ্র দেখুন।
                      </p>
                      <button
                        type="button"
                        onClick={() => navigateTo('support')}
                        className="btn-3d-blue inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[10.5px] font-bold text-white cursor-pointer"
                      >
                        <Phone className="h-3 w-3" />
                        <span>{t('সহায়তা কেন্দ্র', 'Contact Support')}</span>
                      </button>
                    </div>
                    <SupportOfficerIllustration className="h-16 w-16 xl:h-20 xl:w-20" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ========================================================== */}
          {/* PROFILE TAB (NID Details + Photo Upload + Edit Rejected)   */}
          {/* ========================================================== */}
          {activeTab === 'profile' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
              {!effectiveBeneficiary ? (
                <div className="mx-auto max-w-2xl">{renderRegistrationCard()}</div>
              ) : (
                <div className="mx-auto max-w-3xl space-y-4">
                  <div className="glass-card-cyan rounded-2xl p-5 sm:p-6">
                    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-cyan-400/20 pb-4">
                      <div className="flex items-center gap-4 min-w-0">
                        {renderProfileAvatar('h-20 w-20')}
                        <div className="min-w-0">
                          <h2 className="text-lg font-bold text-white truncate">{effectiveBeneficiary.name}</h2>
                          <p className="text-xs text-cyan-200 truncate">{userEmail}</p>
                          <div className="mt-2">
                            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${currentPill.cls}`}>
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>{currentPill.label}</span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={photoSaving}
                        onClick={() => profilePhotoInputRef.current?.click()}
                        className="btn-3d-blue inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer shrink-0"
                      >
                        <Camera className="h-4 w-4" />
                        <span>
                          {photoSaving
                            ? 'আপলোড হচ্ছে...'
                            : effectiveBeneficiary.photoUrl
                              ? 'প্রোফাইল ছবি পরিবর্তন করুন'
                              : 'প্রোফাইল ছবি আপলোড করুন'}
                        </span>
                      </button>
                    </div>

                    {formError && (
                      <div className="mt-3 rounded-xl border border-rose-400/50 bg-rose-500/20 px-3.5 py-2 text-xs text-rose-100">
                        {formError}
                      </div>
                    )}

                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">পূর্ণ নাম</p>
                        <p className="mt-0.5 text-sm font-bold text-white">{effectiveBeneficiary.name}</p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">জাতীয় পরিচয়পত্র (NID) নম্বর</p>
                        <p className="mt-0.5 font-mono text-sm font-bold text-white tabular-nums">
                          {effectiveBeneficiary.nidNumber}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">পিতার নাম</p>
                        <p className="mt-0.5 text-sm font-semibold text-white">{effectiveBeneficiary.fatherName}</p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">মাতার নাম</p>
                        <p className="mt-0.5 text-sm font-semibold text-white">{effectiveBeneficiary.motherName}</p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">মোবাইল নম্বর</p>
                        <p className="mt-0.5 font-mono text-sm font-semibold text-white tabular-nums flex items-center gap-2">
                          <span>{effectiveBeneficiary.phone}</span>
                          {effectiveBeneficiary.phoneVerified && (
                            <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">
                              OTP ভেরিফাইড
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">স্মার্ট কার্ড নম্বর</p>
                        <p className="mt-0.5 font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                          {effectiveBeneficiary.cardNumber}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">ওয়ার্ড</p>
                        <p className="mt-0.5 text-sm font-semibold text-white">
                          {effectiveBeneficiary.ward || 'নির্ধারিত নয়'}
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/10 bg-[#061334]/80 p-3">
                        <p className="text-cyan-300/80">বিতরণ কেন্দ্র</p>
                        <p className="mt-0.5 text-sm font-semibold text-white">
                          {effectiveBeneficiary.center || 'নির্ধারিত নয়'}
                        </p>
                      </div>
                      <div className="sm:col-span-2 rounded-xl border border-indigo-400/25 bg-[#08173D]/80 p-3 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-indigo-300/90">মনোনীত প্রতিনিধি (প্রক্সি গ্রহীতা)</p>
                          <p className="mt-0.5 text-sm font-semibold text-white">
                            {effectiveBeneficiary.nomineeName
                              ? `${effectiveBeneficiary.nomineeName}${
                                  effectiveBeneficiary.nomineeRelation
                                    ? ` (${effectiveBeneficiary.nomineeRelation})`
                                    : ''
                                }${
                                  effectiveBeneficiary.nomineeNid
                                    ? ` · NID: ${effectiveBeneficiary.nomineeNid}`
                                    : ''
                                }`
                              : 'কোনো প্রতিনিধি যুক্ত করা হয়নি'}
                          </p>
                        </div>
                        {beneficiary && (
                          <button
                            type="button"
                            onClick={() => {
                              setWard(beneficiary.ward || '');
                              setCenter(beneficiary.center || '');
                              setNomineeName(beneficiary.nomineeName || '');
                              setNomineeRelation(beneficiary.nomineeRelation || '');
                              setNomineeNid(beneficiary.nomineeNid || '');
                              setNomineePhone(beneficiary.nomineePhone || '');
                              setIsEditingNominee((v) => !v);
                            }}
                            className="btn-3d-blue rounded-lg px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer"
                          >
                            {isEditingNominee ? 'বন্ধ করুন' : 'প্রতিনিধি / এলাকা আপডেট'}
                          </button>
                        )}
                      </div>
                    </div>

                    {beneficiary && isEditingNominee && (
                      <form
                        onSubmit={handleSaveCitizenNomineeAndLocation}
                        className="mt-4 rounded-xl border border-cyan-400/30 bg-[#071538] p-4 space-y-3"
                      >
                        <p className="text-xs font-bold text-cyan-200">
                          ওয়ার্ড, কেন্দ্র ও প্রতিনিধির তথ্য আপডেট করুন
                        </p>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <input
                            type="text"
                            maxLength={VALIDATION_RULES.WARD_MAX}
                            value={ward}
                            onChange={(e) => setWard(e.target.value)}
                            placeholder="ওয়ার্ড (যেমন: ওয়ার্ড ০৪)"
                            className={darkInput}
                          />
                          <input
                            type="text"
                            maxLength={VALIDATION_RULES.CENTER_MAX}
                            value={center}
                            onChange={(e) => setCenter(e.target.value)}
                            placeholder="বিতরণ কেন্দ্র"
                            className={darkInput}
                          />
                          <input
                            type="text"
                            maxLength={VALIDATION_RULES.NAME_MAX}
                            value={nomineeName}
                            onChange={(e) => setNomineeName(e.target.value)}
                            placeholder="প্রতিনিধির নাম"
                            className={darkInput}
                          />
                          <input
                            type="text"
                            maxLength={VALIDATION_RULES.RELATION_MAX}
                            value={nomineeRelation}
                            onChange={(e) => setNomineeRelation(e.target.value)}
                            placeholder="সম্পর্ক (স্ত্রী / পুত্র / কন্যা)"
                            className={darkInput}
                          />
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={17}
                            value={nomineeNid}
                            onChange={(e) => setNomineeNid(e.target.value.replace(/\D/g, ''))}
                            placeholder="প্রতিনিধির NID"
                            className={`${darkInput} font-mono`}
                          />
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={11}
                            value={nomineePhone}
                            onChange={(e) => setNomineePhone(e.target.value.replace(/\D/g, ''))}
                            placeholder="প্রতিনিধির মোবাইল"
                            className={`${darkInput} font-mono`}
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={nomineeSaving}
                          className="btn-3d-emerald rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                        >
                          {nomineeSaving ? 'সংরক্ষণ হচ্ছে...' : 'তথ্য সংরক্ষণ করুন'}
                        </button>
                      </form>
                    )}

                    {beneficiary && (beneficiary.status === 'rejected' || beneficiary.correctionRequested) && (
                      <div
                        className={`mt-5 rounded-xl border p-4 space-y-3 ${
                          beneficiary.status === 'rejected'
                            ? 'border-rose-400/40 bg-rose-500/15'
                            : 'border-amber-400/40 bg-amber-500/15'
                        }`}
                      >
                        <p
                          className={`text-sm font-bold ${
                            beneficiary.status === 'rejected' ? 'text-rose-200' : 'text-amber-200'
                          }`}
                        >
                          {beneficiary.status === 'rejected'
                            ? `বাতিলের কারণ: ${beneficiary.rejectionReason || 'তথ্যে অসঙ্গতি রয়েছে।'}`
                            : `তথ্য সংশোধনের অনুরোধ: ${beneficiary.correctionNote || 'আপনার তথ্য যাচাই ও সংশোধন করে পুনরায় জমা দিন।'}`}
                        </p>
                        {!isEditingRejected ? (
                          <button
                            type="button"
                            onClick={() => {
                              setName(beneficiary.name);
                              setFatherName(beneficiary.fatherName);
                              setMotherName(beneficiary.motherName);
                              setPhone(beneficiary.phone);
                              setPhoneVerified(Boolean(beneficiary.phoneVerified));
                              setWard(beneficiary.ward || '');
                              setCenter(beneficiary.center || '');
                              setNomineeName(beneficiary.nomineeName || '');
                              setNomineeRelation(beneficiary.nomineeRelation || '');
                              setNomineeNid(beneficiary.nomineeNid || '');
                              setNomineePhone(beneficiary.nomineePhone || '');
                              setPhotoUrl(beneficiary.photoUrl || '');
                              setIsEditingRejected(true);
                            }}
                            className="btn-3d-blue rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                          >
                            তথ্য সংশোধন করে পুনরায় আবেদন করুন
                          </button>
                        ) : (
                          <form onSubmit={handleResubmitRejected} className="space-y-3 pt-2">
                            <div>
                              <label className="block text-xs font-semibold text-cyan-100 mb-1">পূর্ণ নাম</label>
                              <input type="text" required value={name} onChange={(e) => setName(e.target.value)} className={darkInput} />
                            </div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div>
                                <label className="block text-xs font-semibold text-cyan-100 mb-1">পিতার নাম</label>
                                <input type="text" required value={fatherName} onChange={(e) => setFatherName(e.target.value)} className={darkInput} />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-cyan-100 mb-1">মাতার নাম</label>
                                <input type="text" required value={motherName} onChange={(e) => setMotherName(e.target.value)} className={darkInput} />
                              </div>
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-cyan-100 mb-1">মোবাইল নম্বর</label>
                              <div className="flex gap-1.5">
                                <input
                                  type="tel"
                                  required
                                  maxLength={11}
                                  value={phone}
                                  onChange={(e) => {
                                    setPhone(e.target.value.replace(/\D/g, ''));
                                    setPhoneVerified(false);
                                  }}
                                  className={`${darkInput} font-mono flex-1`}
                                />
                                <button
                                  type="button"
                                  disabled={otpBusy || !VALIDATION_RULES.PHONE_REGEX.test(phone.trim())}
                                  onClick={handleRequestOtp}
                                  className="btn-3d-blue rounded-xl px-3 text-[11px] font-bold text-white cursor-pointer"
                                >
                                  OTP পাঠান
                                </button>
                              </div>
                            </div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div>
                                <label className="block text-xs font-semibold text-cyan-100 mb-1">ওয়ার্ড (ঐচ্ছিক)</label>
                                <input type="text" maxLength={VALIDATION_RULES.WARD_MAX} value={ward} onChange={(e) => setWard(e.target.value)} placeholder="যেমন: ওয়ার্ড ০৪" className={darkInput} />
                              </div>
                              <div>
                                <label className="block text-xs font-semibold text-cyan-100 mb-1">বিতরণ কেন্দ্র (ঐচ্ছিক)</label>
                                <input type="text" maxLength={VALIDATION_RULES.CENTER_MAX} value={center} onChange={(e) => setCenter(e.target.value)} placeholder="যেমন: সরকারি প্রাথমিক বিদ্যালয়" className={darkInput} />
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <button type="submit" disabled={submitting} className="btn-3d-emerald rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer">
                                {submitting ? 'জমা হচ্ছে...' : 'পুনরায় জমা দিন'}
                              </button>
                              <button type="button" onClick={() => setIsEditingRejected(false)} className="rounded-xl border border-slate-500 px-4 py-2 text-xs font-semibold text-slate-200 cursor-pointer">
                                বাতিল
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* MY ID CARD TAB                                             */}
          {/* ========================================================== */}
          {activeTab === 'card' && (
            <div className="flex-1 min-h-0 overflow-y-auto">
              {!effectiveBeneficiary ? (
                <div className="mx-auto max-w-2xl">{renderRegistrationCard()}</div>
              ) : effectiveBeneficiary.status === 'approved' ? (
                <div className="mx-auto max-w-4xl grid grid-cols-1 gap-4 md:grid-cols-12 items-start">
                  <div className="glass-card-3d md:col-span-7 rounded-2xl p-5">
                    <DigitalIdCard beneficiary={effectiveBeneficiary} settings={settings} />
                  </div>
                  <div className="md:col-span-5 space-y-3">
                    <div className="glass-card-emerald rounded-2xl p-5 space-y-2.5">
                      <div className="flex items-center gap-2 text-emerald-300">
                        <CheckCircle2 className="h-5 w-5" />
                        <h3 className="text-base font-bold text-white">যাচাইকৃত সক্রিয় কার্ড</h3>
                      </div>
                      <p className="text-xs leading-relaxed text-slate-200">
                        বিতরণ কেন্দ্রে আপনার এই QR কোডটি স্ক্যান করে উপস্থিতি কনফার্ম করুন। পণ্য গ্রহণের সাথে সাথেই আপনার অ্যাপে কনফার্মেশন নোটিফিকেশন চলে আসবে।
                      </p>
                      <div className="border-t border-emerald-400/25 pt-3 text-xs text-cyan-100 space-y-1">
                        <p>মাসিক বিতরণ সংখ্যা: মাসে {settings.monthlyFrequency} বার</p>
                        <p>মোট পণ্য গ্রহণ: {distributions.length} বার</p>
                      </div>
                      <button
                        type="button"
                        disabled={photoSaving}
                        onClick={() => profilePhotoInputRef.current?.click()}
                        className="btn-3d-blue w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        <span>{effectiveBeneficiary.photoUrl ? 'কার্ডের ছবি পরিবর্তন করুন' : 'কার্ডে ছবি যুক্ত করুন'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mx-auto max-w-xl glass-card-amber rounded-2xl p-6 space-y-3">
                  <div className="flex items-center gap-3">
                    <Clock className="h-7 w-7 text-amber-300 shrink-0" />
                    <div>
                      <h3 className="text-base font-bold text-white">
                        {effectiveBeneficiary.status === 'pending'
                          ? 'আপনার স্মার্ট কার্ড অনুমোদনের অপেক্ষায় রয়েছে'
                          : 'কার্ড সক্রিয় করতে তথ্য সংশোধন প্রয়োজন'}
                      </h3>
                      <p className="text-xs text-slate-300 mt-0.5">
                        অনুমোদন সম্পন্ন হলে এখানে আপনার ছবিসহ প্রিন্টযোগ্য QR স্মার্ট কার্ড দেখা যাবে।
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateTo('profile')}
                    className="btn-3d-blue rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                  >
                    প্রোফাইল ও ছবি দেখুন
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* DISTRIBUTION SCHEDULE TAB                                  */}
          {/* ========================================================== */}
          {activeTab === 'schedule' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold text-white">বিতরণ সময়সূচি</h2>
                <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-3 py-1 text-xs font-semibold text-cyan-200">
                  মাসে {settings.monthlyFrequency} বার বিতরণ
                </span>
              </div>

              {schedules.length === 0 ? (
                <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-300">
                  এখনো কোনো বিতরণ সময়সূচি ঘোষণা করা হয়নি।
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {schedules.map((sch) => (
                    <div key={sch.id} className="glass-card-3d rounded-2xl p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-base font-bold text-white">{sch.title}</h3>
                          <p className="mt-0.5 text-xs text-cyan-200">
                            {sch.distributionDate} · {sch.dayName} · {sch.timeRange}
                          </p>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold shrink-0 ${
                            sch.isLocked
                              ? 'border border-amber-400/45 bg-amber-500/20 text-amber-200'
                              : 'border border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                          }`}
                        >
                          {sch.isLocked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                          <span>{sch.isLocked ? 'লক করা' : 'চলমান (আনলক)'}</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-xs text-slate-200">
                        <MapPin className="h-4 w-4 text-cyan-300 shrink-0" />
                        <span>
                          {[
                            sch.ward ? `ওয়ার্ড: ${sch.ward}` : '',
                            sch.center ? `কেন্দ্র: ${sch.center}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ') || sch.location}
                        </span>
                      </div>

                      <div className="rounded-xl border border-cyan-400/20 bg-[#061332]/85 p-3 text-xs space-y-1.5">
                        {sch.items.map((item) => (
                          <div key={item.productId} className="flex justify-between text-slate-200">
                            <span>
                              {item.name} ({item.unit})
                            </span>
                            <span className="font-mono font-semibold text-cyan-200 tabular-nums">
                              {formatCurrency(item.price)}
                            </span>
                          </div>
                        ))}
                        <div className="flex justify-between border-t border-cyan-400/20 pt-1.5 font-bold text-amber-300">
                          <span>প্যাকেজ মোট মূল্য</span>
                          <span className="font-mono tabular-nums">{formatCurrency(sch.totalPrice)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* ELIGIBLE PRODUCTS TAB                                      */}
          {/* ========================================================== */}
          {activeTab === 'products' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-white">ন্যায্য মূল্যের পণ্য তালিকা</h2>
                <span className="text-xs text-cyan-200">মোট সক্রিয় পণ্য: {activeProducts.length}টি</span>
              </div>

              {activeProducts.length === 0 ? (
                <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-300">
                  কোনো সক্রিয় পণ্য যুক্ত করা হয়নি।
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {activeProducts.map((p, idx) => (
                    <div key={p.id} className="glass-card-emerald rounded-2xl p-4 flex items-center gap-3">
                      <Product3DPackIllustration name={p.name} index={idx} />
                      <div className="flex-1 min-w-0">
                        <p className="truncate text-sm font-bold text-white">{p.name}</p>
                        <p className="text-xs text-cyan-200/80">পরিমাণ: {p.unit}</p>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                            {formatCurrency(p.fairPrice)}
                          </span>
                          {p.marketPrice && p.marketPrice > p.fairPrice && (
                            <span className="font-mono text-[11px] text-slate-400 line-through tabular-nums">
                              {formatCurrency(p.marketPrice)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* MY DISTRIBUTION HISTORY TAB                                */}
          {/* ========================================================== */}
          {activeTab === 'history' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
              <h2 className="text-lg font-bold text-white">আমার পণ্য গ্রহণের ইতিহাস</h2>
              {distributions.length === 0 ? (
                <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-300">
                  আপনি এখনো কোনো পণ্য গ্রহণ করেননি।
                </div>
              ) : (
                <div className="glass-card-3d rounded-2xl overflow-hidden divide-y divide-slate-800/70">
                  {distributions.map((rec) => (
                    <div key={rec.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                      <div>
                        <p className="text-sm font-bold text-white">{rec.scheduleTitle}</p>
                        <p className="text-xs text-cyan-200/80">
                          তারিখ: {rec.distributionDate} · কনফার্ম: {formatTimestamp(rec.confirmedAt)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                          {formatCurrency(rec.totalPrice)}
                        </p>
                        <p className="text-xs font-semibold text-emerald-300">গৃহীত হয়েছে</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* NOTIFICATIONS TAB                                          */}
          {/* ========================================================== */}
          {activeTab === 'notifications' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 max-w-3xl">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-white">নোটিফিকেশন ও ঘোষণা</h2>
                  <span className="rounded-lg border border-cyan-400/25 bg-[#0A183D] px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                    {visibleNotifications.length}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {visibleNotifications.length > 0 && (
                    confirmClearNotifs ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-rose-200">সব মুছবেন?</span>
                        <button
                          type="button"
                          disabled={clearingAllNotifs}
                          onClick={handleClearAllCitizenNotifications}
                          className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700 cursor-pointer"
                        >
                          {clearingAllNotifs ? 'মুছছে...' : 'হ্যাঁ, মুছুন'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearNotifs(false)}
                          className="rounded-lg border border-slate-600 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/5 cursor-pointer"
                        >
                          বাতিল
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearNotifs(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>সব মুছুন</span>
                      </button>
                    )
                  )}
                  {isPushSupported() && (
                    <button
                      type="button"
                      onClick={handleEnableBrowserPush}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold cursor-pointer ${
                        pushPerm === 'granted'
                          ? 'border border-emerald-400/45 bg-emerald-500/20 text-emerald-200'
                          : 'btn-3d-blue text-white'
                      }`}
                    >
                      <Bell className="h-3.5 w-3.5" />
                      <span>
                        {pushPerm === 'granted'
                          ? 'পুশ নোটিফিকেশন চালু ✓'
                          : 'পুশ নোটিফিকেশন চালু করুন'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
              {visibleNotifications.length === 0 ? (
                <div className="glass-card-3d rounded-2xl p-8 text-center text-sm text-slate-300">
                  এখনো কোনো নোটিফিকেশন আসেনি।
                </div>
              ) : (
                <div className="space-y-3 max-w-3xl">
                  {visibleNotifications.map((n, idx) => (
                    <div key={n.id} className="glass-card-violet rounded-2xl p-4 sm:p-5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className={`${idx % 2 === 0 ? 'orb-3d-emerald' : 'orb-3d-cyan'} flex h-7 w-7 items-center justify-center rounded-full text-white shrink-0 mt-0.5`}>
                            <Megaphone className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold text-cyan-300">
                              {n.type === 'delivery_confirmed'
                                ? 'পণ্য গ্রহণ কনফার্মেশন'
                                : n.type === 'account_approved'
                                  ? 'কার্ড অনুমোদন'
                                  : n.type === 'account_rejected'
                                    ? 'আবেদন আপডেট'
                                    : 'বিতরণ সময়সূচি ঘোষণা'}
                            </p>
                            <h3 className="text-sm sm:text-base font-bold text-white">{n.title}</h3>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {formatTimestamp(n.createdAt)}
                          </span>
                          <button
                            type="button"
                            disabled={deletingNotifId === n.id}
                            onClick={() => handleDeleteCitizenNotification(n)}
                            title="নোটিফিকেশন মুছুন"
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{deletingNotifId === n.id ? 'মুছছে...' : 'মুছুন'}</span>
                          </button>
                        </div>
                      </div>
                      <p className="mt-2 whitespace-pre-line text-xs sm:text-sm leading-relaxed text-slate-200">
                        {n.message}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ========================================================== */}
          {/* HELP & SUPPORT TAB                                         */}
          {/* ========================================================== */}
          {activeTab === 'support' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-4">
              <div className="mx-auto max-w-3xl glass-card-cyan rounded-2xl p-6 flex flex-col sm:flex-row items-center gap-5">
                <SupportOfficerIllustration className="h-28 w-28" />
                <div className="space-y-2 text-center sm:text-left">
                  <h2 className="text-lg font-bold text-white">সহায়তা ও নিরাপদ বিতরণ নির্দেশিকা</h2>
                  <p className="text-xs sm:text-sm leading-relaxed text-slate-200">
                    আপনার স্মার্ট কার্ড, প্রোফাইল ছবি আপডেট, NID তথ্য সংশোধন বা বিতরণ সময়সূচি সংক্রান্ত কোনো সহায়তা প্রয়োজন হলে আপনার নিকটস্থ ওয়ার্ড বিতরণ কেন্দ্র বা সাব-অ্যাডমিন অফিসারের সাথে যোগাযোগ করুন।
                  </p>
                  <div className="flex flex-wrap justify-center sm:justify-start gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => navigateTo('card')}
                      className="btn-3d-emerald rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      আমার স্মার্ট কার্ড দেখুন
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('schedule')}
                      className="btn-3d-blue rounded-xl px-4 py-2 text-xs font-bold text-white cursor-pointer"
                    >
                      বিতরণ সময়সূচি দেখুন
                    </button>
                  </div>
                </div>
              </div>

              <div className="mx-auto max-w-3xl grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="glass-card-3d rounded-2xl p-4 space-y-1.5">
                  <UserCheck className="h-5 w-5 text-emerald-300" />
                  <h3 className="text-sm font-bold text-white">১. অনুমোদনের পর কার্ড</h3>
                  <p className="text-xs text-slate-300">
                    NID যাচাই সম্পন্ন হলে আপনার ছবিসহ ডিজিটাল QR স্মার্ট কার্ড প্রিন্ট ও ব্যবহারযোগ্য হবে।
                  </p>
                </div>
                <div className="glass-card-3d rounded-2xl p-4 space-y-1.5">
                  <ShieldCheck className="h-5 w-5 text-cyan-300" />
                  <h3 className="text-sm font-bold text-white">২. এক-বার উপস্থিতি</h3>
                  <p className="text-xs text-slate-300">
                    প্রতি বিতরণ দিবসে একজন সদস্য কেবল একবারই পণ্য গ্রহণ করতে পারবেন।
                  </p>
                </div>
                <div className="glass-card-3d rounded-2xl p-4 space-y-1.5">
                  <Bell className="h-5 w-5 text-amber-300" />
                  <h3 className="text-sm font-bold text-white">৩. তাৎক্ষণিক বার্তা</h3>
                  <p className="text-xs text-slate-300">
                    পণ্য গ্রহণ কনফার্ম হওয়ার সাথে সাথেই অ্যাপে রশিদ ও নোটিফিকেশন পাবেন।
                  </p>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (ONLY shown on Mobile < md) */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid h-14 grid-cols-4 border-t border-cyan-400/25 bg-[#06122F]/95 backdrop-blur-xl md:hidden">
        {[
          { id: 'home' as const, label: 'হোম', icon: Home },
          { id: 'card' as const, label: 'স্মার্ট কার্ড', icon: CreditCard },
          { id: 'schedule' as const, label: 'সময়সূচি', icon: CalendarDays },
          { id: 'notifications' as const, label: 'নোটিফিকেশন', icon: Bell, badge: unreadCount },
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
                active ? 'text-cyan-300' : 'text-slate-400'
              }`}
            >
              <div className="relative">
                <Icon className="h-4 w-4" />
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute -right-2 -top-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-rose-600 px-1 font-mono text-[8px] font-bold text-white">
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                )}
              </div>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
