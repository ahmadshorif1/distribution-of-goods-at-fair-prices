import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  MousePointerClick,
  Power,
  Send,
  ShieldCheck,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  getStarterCommandsForRole,
  processVoiceCommand,
  type AgentAction,
  type AgentConfirmationSpec,
  type AgentQuickOption,
  type VoiceAgentContext,
  type VoiceAgentMemory,
} from '../services/voiceAgentBrain';

// Local Web Speech API types for strict TypeScript compatibility
interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

type MascotMood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'flying' | 'clicking' | 'off';

export interface AgentActionResult {
  ok: boolean;
  message: string;
}

type ConfirmationStatus = 'pending' | 'running' | 'confirmed' | 'cancelled' | 'failed';

interface ChatMessage {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  options?: AgentQuickOption[];
  clickedLabel?: string;
  confirmation?: AgentConfirmationSpec;
  confirmationStatus?: ConfirmationStatus;
  resultTone?: 'success' | 'error';
}

const CONFIRM_TONE_CLASSES: Record<
  AgentConfirmationSpec['tone'],
  { card: string; header: string; confirmBtn: string }
> = {
  emerald: {
    card: 'border-emerald-400/45 bg-emerald-950/55',
    header: 'text-emerald-200',
    confirmBtn: 'bg-emerald-500 text-[#031320] hover:bg-emerald-400',
  },
  amber: {
    card: 'border-amber-400/45 bg-amber-950/50',
    header: 'text-amber-200',
    confirmBtn: 'bg-amber-400 text-[#1b1202] hover:bg-amber-300',
  },
  rose: {
    card: 'border-rose-400/45 bg-rose-950/55',
    header: 'text-rose-200',
    confirmBtn: 'bg-rose-500 text-white hover:bg-rose-400',
  },
  cyan: {
    card: 'border-cyan-400/45 bg-cyan-950/55',
    header: 'text-cyan-200',
    confirmBtn: 'bg-cyan-400 text-[#031320] hover:bg-cyan-300',
  },
};

interface FlightState {
  phase: 'going' | 'clicking' | 'returning';
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  label: string;
}

export interface FloatingVoiceAgentProps {
  context: VoiceAgentContext;
  onExecuteAction: (action: AgentAction) => void | Promise<AgentActionResult | void>;
  heroSlotSelector?: string;
}

const DEFAULT_HERO_SLOT_SELECTOR = '[data-voice-agent-slot="true"]';

function findVisibleHeroSlot(selector: string): HTMLElement | null {
  if (typeof document === 'undefined' || typeof window === 'undefined') return null;
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of candidates) {
    if (!el.isConnected) continue;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    if (el.offsetParent !== null) return el;
  }
  return null;
}

const ENABLED_STORAGE_KEY = 'tcb_voice_agent_enabled_v1';
const MUTED_STORAGE_KEY = 'tcb_voice_agent_muted_v1';
const LANG_STORAGE_KEY = 'tcb_voice_agent_lang_v1';

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

function saveBoolPref(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

function findVisibleTargetElement(tabId?: string): HTMLElement | null {
  if (typeof document === 'undefined' || !tabId) return null;
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(`[data-agent-tab="${tabId}"]`)
  );
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (
      rect.width > 8 &&
      rect.height > 8 &&
      rect.right > 0 &&
      rect.left < window.innerWidth &&
      rect.bottom > 0 &&
      rect.top < window.innerHeight
    ) {
      return el;
    }
  }
  const menuBtn = document.querySelector<HTMLElement>('[data-agent-menu="true"]');
  if (menuBtn) {
    const rect = menuBtn.getBoundingClientRect();
    if (rect.width > 8 && rect.height > 8) return menuBtn;
  }
  return null;
}

const AgentMascotSvg: React.FC<{ mood: MascotMood; sizeClass?: string }> = ({
  mood,
  sizeClass = 'h-12 w-12',
}) => {
  const isListening = mood === 'listening';
  const isSpeaking = mood === 'speaking';
  const isFlying = mood === 'flying';
  const isClicking = mood === 'clicking';
  const isOff = mood === 'off';
  const accentColor = isListening
    ? '#34D399'
    : isClicking
      ? '#FBBF24'
      : isOff
        ? '#64748B'
        : '#38BDF8';

  return (
    <svg
      viewBox="0 0 64 64"
      className={`${sizeClass} select-none drop-shadow-[0_6px_14px_rgba(6,182,212,0.42)]`}
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="agentBodyGrad" cx="35%" cy="25%" r="75%">
          <stop offset="0%" stopColor={isOff ? '#334155' : '#1E4C9A'} />
          <stop offset="55%" stopColor={isOff ? '#1E293B' : '#0B1F4E'} />
          <stop offset="100%" stopColor="#040B22" />
        </radialGradient>
        <linearGradient id="agentVisorGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#030B1E" />
          <stop offset="100%" stopColor="#0A1E46" />
        </linearGradient>
        <linearGradient id="agentRimGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={isOff ? '#475569' : '#67E8F9'} />
          <stop offset="50%" stopColor={isListening ? '#34D399' : isOff ? '#334155' : '#38BDF8'} />
          <stop offset="100%" stopColor={isOff ? '#1E293B' : '#10B981'} />
        </linearGradient>
      </defs>

      {/* Antenna / Crown node */}
      <line
        x1="32"
        y1="6"
        x2="32"
        y2="13"
        stroke={accentColor}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="32" cy="5.5" r="3.2" fill={accentColor} />
      {!isOff && (
        <circle cx="32" cy="5.5" r="5.5" fill={accentColor} opacity={isListening ? '0.38' : '0.18'} />
      )}

      {/* Ear acoustic pods */}
      <rect x="6" y="26" width="5.5" height="14" rx="2.75" fill={accentColor} opacity={isOff ? '0.45' : '0.9'} />
      <rect x="52.5" y="26" width="5.5" height="14" rx="2.75" fill={accentColor} opacity={isOff ? '0.45' : '0.9'} />

      {/* Main ceramic floating head/body */}
      <rect
        x="11"
        y="12"
        width="42"
        height="40"
        rx="18"
        fill="url(#agentBodyGrad)"
        stroke="url(#agentRimGrad)"
        strokeWidth="2.2"
      />

      {/* Specular glossy highlight */}
      <path
        d="M21 17.5C25 15.2 35 15 41 17.2"
        stroke="#E0F2FE"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity={isOff ? '0.18' : '0.52'}
        fill="none"
      />

      {/* Dark recessed visor */}
      <rect
        x="16.5"
        y="21"
        width="31"
        height="21.5"
        rx="10"
        fill="url(#agentVisorGrad)"
        stroke={accentColor}
        strokeWidth="1"
        strokeOpacity={isOff ? '0.25' : '0.6'}
      />

      {/* Expressive eyes */}
      {isOff ? (
        <>
          <line x1="22.5" y1="30.5" x2="28" y2="30.5" stroke="#64748B" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="36" y1="30.5" x2="41.5" y2="30.5" stroke="#64748B" strokeWidth="2.2" strokeLinecap="round" />
        </>
      ) : isClicking ? (
        <>
          <path d="M22.5 31L25.5 28.5L28.5 31" stroke="#FDE68A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <path d="M35.5 31L38.5 28.5L41.5 31" stroke="#FDE68A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      ) : (
        <g className="agent-eye-blink">
          <ellipse
            cx={isFlying ? 24 : 25.5}
            cy="29.5"
            rx={isListening ? 3.2 : 2.8}
            ry={isListening ? 4 : 3.5}
            fill={accentColor}
          />
          <ellipse
            cx={isFlying ? 37 : 38.5}
            cy="29.5"
            rx={isListening ? 3.2 : 2.8}
            ry={isListening ? 4 : 3.5}
            fill={accentColor}
          />
          <circle cx={isFlying ? 23.2 : 24.7} cy="28.1" r="1.1" fill="#F0F9FF" />
          <circle cx={isFlying ? 36.2 : 37.7} cy="28.1" r="1.1" fill="#F0F9FF" />
        </g>
      )}

      {/* Mouth / waveform */}
      {isOff ? (
        <line x1="29.5" y1="36.8" x2="34.5" y2="36.8" stroke="#475569" strokeWidth="1.6" strokeLinecap="round" />
      ) : isListening || isSpeaking ? (
        <g>
          <rect x="26" y="34.5" width="2" height="5" rx="1" fill={accentColor} className="agent-wave-1" />
          <rect x="29.5" y="33.5" width="2" height="7" rx="1" fill="#67E8F9" className="agent-wave-2" />
          <rect x="33" y="34" width="2" height="6" rx="1" fill={accentColor} className="agent-wave-3" />
          <rect x="36.5" y="35" width="2" height="4" rx="1" fill="#34D399" className="agent-wave-1" />
        </g>
      ) : (
        <path
          d="M27.5 36.2Q32 39.6 36.5 36.2"
          stroke={isClicking ? '#FDE68A' : '#67E8F9'}
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      )}

      {/* Lower hover thruster glow */}
      {!isOff && (
        <ellipse
          cx="32"
          cy="56.5"
          rx={isFlying ? 12 : 9}
          ry={isFlying ? 3.2 : 2.2}
          fill={accentColor}
          opacity={isFlying ? '0.68' : '0.36'}
        />
      )}
    </svg>
  );
};

export const FloatingVoiceAgent: React.FC<FloatingVoiceAgentProps> = ({
  context,
  onExecuteAction,
  heroSlotSelector = DEFAULT_HERO_SLOT_SELECTOR,
}) => {
  const [enabled, setEnabled] = useState<boolean>(() => readBoolPref(ENABLED_STORAGE_KEY, true));
  const [muted, setMuted] = useState<boolean>(() => readBoolPref(MUTED_STORAGE_KEY, false));
  const [speechLang, setSpeechLang] = useState<'bn-BD' | 'en-US'>(() => {
    try {
      return localStorage.getItem(LANG_STORAGE_KEY) === 'en-US' ? 'en-US' : 'bn-BD';
    } catch {
      return 'bn-BD';
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [inputText, setInputText] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [flight, setFlight] = useState<FlightState | null>(null);
  const [bubbleHint, setBubbleHint] = useState<string | null>(null);
  const [executingConfId, setExecutingConfId] = useState<string | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncSlot = () => {
      const next = findVisibleHeroSlot(heroSlotSelector);
      setPortalTarget((prev) => (prev === next ? prev : next));
    };

    syncSlot();
    const rafId = window.requestAnimationFrame(syncSlot);
    window.addEventListener('resize', syncSlot);
    window.addEventListener('orientationchange', syncSlot);

    const mediaQueries = [
      '(min-width: 340px)',
      '(min-width: 640px)',
      '(min-width: 1024px)',
    ].map((q) => window.matchMedia(q));
    mediaQueries.forEach((mq) => mq.addEventListener('change', syncSlot));

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncSlot);
      window.removeEventListener('orientationchange', syncSlot);
      mediaQueries.forEach((mq) => mq.removeEventListener('change', syncSlot));
    };
  }, [heroSlotSelector, context.activeTab, context.role]);

  const memoryRef = useRef<VoiceAgentMemory>({});
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const dockBtnRef = useRef<HTMLButtonElement | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<number[]>([]);
  const lastTranscriptRef = useRef<string>('');
  const executingConfIdRef = useRef<string | null>(null);
  const latestCtxRef = useRef<VoiceAgentContext>(context);
  const latestActionCbRef = useRef(onExecuteAction);

  latestCtxRef.current = context;
  latestActionCbRef.current = onExecuteAction;

  const speechSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), []);
  const starterCommands = useMemo(
    () => getStarterCommandsForRole(context.role),
    [context.role]
  );

  const clearScheduledTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const stopSpeaking = useCallback(() => {
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {
      // ignore synthesis cancel errors
    }
    setSpeaking(false);
  }, []);

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current;
    if (rec) {
      recognitionRef.current = null;
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // ignore stop errors
      }
    }
    setListening(false);
    setInterimText('');
  }, []);

  useEffect(() => {
    return () => {
      clearScheduledTimers();
      stopListening();
      stopSpeaking();
    };
  }, [clearScheduledTimers, stopListening, stopSpeaking]);

  useEffect(() => {
    if (drawerOpen) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, interimText, drawerOpen]);

  // Warm up browser speech synthesis voices list on Chrome/Android
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.getVoices();
    } catch {
      // non-fatal
    }
  }, []);

  const speakText = useCallback(
    (text: string, forceUnmuted?: boolean) => {
      const effectiveMuted = forceUnmuted === true ? false : muted;
      if (effectiveMuted || !text.trim()) return;
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text.slice(0, 380));
        const voices = window.speechSynthesis.getVoices();
        const bnVoice =
          voices.find((v) => v.lang.toLowerCase() === 'bn-bd') ||
          voices.find((v) => v.lang.toLowerCase().startsWith('bn')) ||
          null;

        if (bnVoice) {
          utterance.voice = bnVoice;
          utterance.lang = bnVoice.lang;
        } else {
          utterance.lang = 'bn-BD';
        }
        utterance.rate = 1.02;
        utterance.pitch = 1.02;
        utterance.onstart = () => setSpeaking(true);
        utterance.onend = () => setSpeaking(false);
        utterance.onerror = () => setSpeaking(false);
        window.speechSynthesis.speak(utterance);
      } catch {
        setSpeaking(false);
      }
    },
    [muted]
  );

  const toggleEnabled = useCallback(
    (next: boolean) => {
      setEnabled(next);
      saveBoolPref(ENABLED_STORAGE_KEY, next);
      if (!next) {
        clearScheduledTimers();
        stopListening();
        stopSpeaking();
        setFlight(null);
        setDrawerOpen(false);
        setMicError(null);
      } else {
        setBubbleHint('ভয়েস সহায়ক চালু হয়েছে');
        const id = window.setTimeout(() => setBubbleHint(null), 2400);
        timersRef.current.push(id);
      }
    },
    [clearScheduledTimers, stopListening, stopSpeaking]
  );

  const toggleMuted = useCallback(
    (next?: boolean) => {
      setMuted((prev) => {
        const val = typeof next === 'boolean' ? next : !prev;
        saveBoolPref(MUTED_STORAGE_KEY, val);
        if (val) stopSpeaking();
        return val;
      });
    },
    [stopSpeaking]
  );

  const setConfirmationStatusById = useCallback(
    (confId: string, status: ConfirmationStatus) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.confirmation?.id === confId ? { ...m, confirmationStatus: status } : m
        )
      );
    },
    []
  );

  const runActionAndReport = useCallback(
    async (action: AgentAction, confirmationId?: string) => {
      try {
        const result = await Promise.resolve(latestActionCbRef.current(action));
        if (result && typeof result === 'object' && 'ok' in result) {
          if (confirmationId) {
            setConfirmationStatusById(confirmationId, result.ok ? 'confirmed' : 'failed');
          }
          const outcomeMsg: ChatMessage = {
            id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sender: 'agent',
            text: result.message,
            resultTone: result.ok ? 'success' : 'error',
          };
          setMessages((prev) => [...prev.slice(-22), outcomeMsg]);
          speakText(result.message);
        } else if (confirmationId) {
          setConfirmationStatusById(confirmationId, 'confirmed');
        }
      } catch {
        if (confirmationId) {
          setConfirmationStatusById(confirmationId, 'failed');
        }
        const failText = 'দুঃখিত, কাজটি সম্পন্ন করা যায়নি। অনুগ্রহ করে আবার চেষ্টা করুন।';
        setMessages((prev) => [
          ...prev.slice(-22),
          {
            id: `r_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sender: 'agent',
            text: failText,
            resultTone: 'error',
          },
        ]);
        speakText(failText);
      } finally {
        if (confirmationId && executingConfIdRef.current === confirmationId) {
          executingConfIdRef.current = null;
          setExecutingConfId(null);
        }
      }
    },
    [setConfirmationStatusById, speakText]
  );

  const flyAndPerformAction = useCallback(
    (action: AgentAction, confirmationId?: string) => {
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;

      const targetEl = findVisibleTargetElement(action.tabId);
      const dockRect = dockBtnRef.current?.getBoundingClientRect();

      if (!targetEl || !dockRect || prefersReducedMotion) {
        if (targetEl) {
          targetEl.classList.add('agent-target-flash');
          const removeId = window.setTimeout(
            () => targetEl.classList.remove('agent-target-flash'),
            950
          );
          timersRef.current.push(removeId);
        }
        void runActionAndReport(action, confirmationId);
        return;
      }

      const targetRect = targetEl.getBoundingClientRect();
      const startX = dockRect.left + dockRect.width / 2;
      const startY = dockRect.top + dockRect.height / 2;
      const targetX = Math.max(
        36,
        Math.min(window.innerWidth - 36, targetRect.left + targetRect.width / 2)
      );
      const targetY = Math.max(
        36,
        Math.min(window.innerHeight - 36, targetRect.top + targetRect.height / 2)
      );
      const label = action.targetLabel || action.tabId || 'অপশন';

      setFlight({ phase: 'going', startX, startY, targetX, targetY, label });

      const clickTimer = window.setTimeout(() => {
        setFlight((prev) => (prev ? { ...prev, phase: 'clicking' } : null));
        targetEl.classList.add('agent-target-flash');
        void runActionAndReport(action, confirmationId);

        const unflashTimer = window.setTimeout(() => {
          targetEl.classList.remove('agent-target-flash');
        }, 1050);
        timersRef.current.push(unflashTimer);

        const returnTimer = window.setTimeout(() => {
          setFlight((prev) => (prev ? { ...prev, phase: 'returning' } : null));
          const endTimer = window.setTimeout(() => {
            setFlight(null);
          }, 440);
          timersRef.current.push(endTimer);
        }, 360);
        timersRef.current.push(returnTimer);
      }, 520);
      timersRef.current.push(clickTimer);
    },
    [runActionAndReport]
  );

  const handleConfirmCard = useCallback(
    (conf: AgentConfirmationSpec) => {
      if (executingConfIdRef.current) return;
      stopSpeaking();
      executingConfIdRef.current = conf.id;
      setExecutingConfId(conf.id);

      if (memoryRef.current.pendingConfirmation?.id === conf.id) {
        memoryRef.current = { ...memoryRef.current, pendingConfirmation: undefined };
      }

      setConfirmationStatusById(conf.id, 'running');
      flyAndPerformAction(conf.action, conf.id);
    },
    [flyAndPerformAction, setConfirmationStatusById, stopSpeaking]
  );

  const handleCancelCard = useCallback(
    (conf: AgentConfirmationSpec) => {
      if (executingConfIdRef.current === conf.id) return;
      if (memoryRef.current.pendingConfirmation?.id === conf.id) {
        memoryRef.current = { ...memoryRef.current, pendingConfirmation: undefined };
      }
      setConfirmationStatusById(conf.id, 'cancelled');
      const cancelText = 'কাজটি বাতিল করা হয়েছে। কোনো পরিবর্তন করা হয়নি।';
      setMessages((prev) => [
        ...prev.slice(-22),
        {
          id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sender: 'agent',
          text: cancelText,
        },
      ]);
      speakText(cancelText);
    },
    [setConfirmationStatusById, speakText]
  );

  const handleCommand = useCallback(
    (rawCommand: string) => {
      const cleaned = rawCommand.trim();
      if (!cleaned) return;
      if (executingConfIdRef.current) {
        setMicError('আগের নিশ্চিত করা কাজটি চলছে, এক মুহূর্ত অপেক্ষা করুন।');
        return;
      }
      setMicError(null);
      setInputText('');
      setDrawerOpen(true);

      const userMsg: ChatMessage = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'user',
        text: cleaned,
      };

      const res = processVoiceCommand(cleaned, latestCtxRef.current, memoryRef.current);
      memoryRef.current = res.memory;

      const confirmedId = res.confirmedActionId;
      const cancelledId = res.cancelledActionId;

      if (confirmedId && res.action) {
        executingConfIdRef.current = confirmedId;
        setExecutingConfId(confirmedId);
      }

      const agentMsg: ChatMessage = {
        id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'agent',
        text: res.reply,
        options: res.options,
        clickedLabel:
          !confirmedId && res.action?.tabId ? res.action.targetLabel : undefined,
        confirmation: res.confirmation,
        confirmationStatus: res.confirmation ? 'pending' : undefined,
      };

      setMessages((prev) => {
        const updated = prev.slice(-20).map((m) => {
          if (!m.confirmation || m.confirmationStatus !== 'pending') return m;
          if (confirmedId && m.confirmation.id === confirmedId) {
            return { ...m, confirmationStatus: 'running' as const };
          }
          if (cancelledId && m.confirmation.id === cancelledId) {
            return { ...m, confirmationStatus: 'cancelled' as const };
          }
          if (res.confirmation && m.confirmation.id !== res.confirmation.id) {
            return { ...m, confirmationStatus: 'cancelled' as const };
          }
          return m;
        });
        return [...updated, userMsg, agentMsg];
      });

      if (res.action?.type === 'toggle_mute') {
        const nextMuted = Boolean(res.action.muted);
        toggleMuted(nextMuted);
        if (!nextMuted) {
          speakText(res.spokenReply ?? res.reply, true);
        }
        return;
      }

      if (res.action?.type === 'turn_off') {
        speakText(res.spokenReply ?? res.reply);
        const offTimer = window.setTimeout(() => toggleEnabled(false), 1100);
        timersRef.current.push(offTimer);
        return;
      }

      // For voice-confirmed mutations, let runActionAndReport speak the verified outcome cleanly
      if (!confirmedId) {
        speakText(res.spokenReply ?? res.reply);
      }

      if (res.action) {
        flyAndPerformAction(res.action, confirmedId);
      }
    },
    [flyAndPerformAction, speakText, toggleEnabled, toggleMuted]
  );

  const startListening = useCallback(() => {
    setMicError(null);
    if (!enabled) return;

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setDrawerOpen(true);
      setMicError('এই ব্রাউজারে ফ্রি ভয়েস ইনপুট সমর্থিত নয়। নিচের বক্সে বাংলা বা ইংরেজিতে লিখে অর্ডার দিন।');
      return;
    }

    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setDrawerOpen(true);
      setMicError('মাইক্রোফোন ব্যবহারের জন্য নিরাপদ HTTPS সংযোগ প্রয়োজন।');
      return;
    }

    stopSpeaking();
    stopListening();
    setDrawerOpen(true);
    lastTranscriptRef.current = '';

    try {
      const rec = new Ctor();
      rec.lang = speechLang;
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        setListening(true);
        setInterimText('');
      };

      rec.onresult = (event) => {
        let finalStr = '';
        let interimStr = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          const chunk = item[0]?.transcript || '';
          if (item.isFinal) {
            finalStr += chunk;
          } else {
            interimStr += chunk;
          }
        }
        const combined = (finalStr || interimStr).trim();
        if (combined) {
          lastTranscriptRef.current = combined;
          setInterimText(combined);
        }
        if (finalStr.trim()) {
          const spoken = finalStr.trim();
          lastTranscriptRef.current = '';
          setInterimText('');
          stopListening();
          handleCommand(spoken);
        }
      };

      rec.onerror = (event) => {
        const code = event.error;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicError('মাইক্রোফোনের অনুমতি দেওয়া হয়নি। ব্রাউজার থেকে মাইক্রোফোন Allow করুন অথবা লিখে অর্ডার দিন।');
        } else if (code === 'no-speech') {
          setMicError('কোনো কথা শোনা যায়নি। মাইক বাটনে চাপ দিয়ে স্পষ্টভাবে বলুন।');
        } else if (code === 'audio-capture') {
          setMicError('কোনো মাইক্রোফোন পাওয়া যায়নি।');
        } else if (code === 'network') {
          setMicError('ভয়েস চেনার জন্য ইন্টারনেট সংযোগ প্রয়োজন; অফলাইনে নিচে টাইপ করে সব কমান্ড চালাতে পারবেন।');
        } else if (code !== 'aborted') {
          setMicError('ভয়েস শোনা যায়নি, আবার চেষ্টা করুন অথবা নিচে টাইপ করুন।');
        }
        setListening(false);
        setInterimText('');
        recognitionRef.current = null;
      };

      rec.onend = () => {
        const leftover = lastTranscriptRef.current.trim();
        lastTranscriptRef.current = '';
        setListening(false);
        setInterimText('');
        recognitionRef.current = null;
        if (leftover) {
          handleCommand(leftover);
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      setListening(false);
      setMicError('মাইক্রোফোন চালু করা যায়নি। নিচে লিখে অর্ডার দিন।');
    }
  }, [enabled, handleCommand, speechLang, stopListening, stopSpeaking]);

  const currentMood: MascotMood = !enabled
    ? 'off'
    : flight?.phase === 'clicking'
      ? 'clicking'
      : flight
        ? 'flying'
        : listening
          ? 'listening'
          : speaking
            ? 'speaking'
            : 'idle';

  const roleSubtitle =
    context.role === 'admin'
      ? 'অ্যাডমিন সহায়ক'
      : context.role === 'sub_admin'
        ? 'এলাকাভিত্তিক সহায়ক'
        : 'নাগরিক সহায়ক';

  return (
    <div className="voice-agent-no-print">
      {/* Flying Mascot & Target Click Ripple Overlay */}
      <AnimatePresence>
        {flight && (
          <div className="pointer-events-none fixed inset-0 z-[90] overflow-hidden">
            {/* Target click ripple ring */}
            {flight.phase === 'clicking' && (
              <motion.div
                initial={{
                  x: flight.targetX - 32,
                  y: flight.targetY - 32,
                  scale: 0.45,
                  opacity: 0.95,
                }}
                animate={{
                  x: flight.targetX - 32,
                  y: flight.targetY - 32,
                  scale: 1.9,
                  opacity: 0,
                }}
                transition={{ duration: 0.55, ease: 'easeOut' }}
                className="fixed left-0 top-0 h-16 w-16 rounded-full border-2 border-cyan-300 bg-cyan-400/20"
              />
            )}

            {/* Flying Character */}
            <motion.div
              initial={{
                x: flight.startX - 28,
                y: flight.startY - 28,
                scale: 1,
                rotate: flight.targetX < flight.startX ? -14 : 14,
              }}
              animate={
                flight.phase === 'going'
                  ? {
                      x: flight.targetX - 28,
                      y: flight.targetY - 34,
                      scale: 1.08,
                      rotate: flight.targetX < flight.startX ? -12 : 12,
                    }
                  : flight.phase === 'clicking'
                    ? {
                        x: flight.targetX - 28,
                        y: flight.targetY - 26,
                        scale: 0.88,
                        rotate: 0,
                      }
                    : {
                        x: flight.startX - 28,
                        y: flight.startY - 28,
                        scale: 1,
                        rotate: 0,
                      }
              }
              transition={{
                type: 'spring',
                stiffness: flight.phase === 'clicking' ? 420 : 185,
                damping: flight.phase === 'clicking' ? 20 : 22,
                mass: 0.8,
              }}
              className="fixed left-0 top-0 flex flex-col items-center"
            >
              <div className="relative">
                <AgentMascotSvg
                  mood={flight.phase === 'clicking' ? 'clicking' : 'flying'}
                  sizeClass="h-14 w-14"
                />
                {flight.phase === 'clicking' && (
                  <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full bg-amber-400 text-[#041029] shadow-lg">
                    <MousePointerClick className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>
              <div className="mt-1 whitespace-nowrap rounded-lg border border-cyan-300/60 bg-[#04102A]/95 px-2.5 py-0.5 text-[10.5px] font-semibold text-cyan-100 shadow-lg backdrop-blur-md">
                {flight.phase === 'clicking'
                  ? `ক্লিক: ${flight.label}`
                  : flight.phase === 'going'
                    ? `যাচ্ছে: ${flight.label}`
                    : 'ফিরে আসছে'}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Docked Floating Area (bottom-right, safely above mobile bottom nav) */}
      <div className="fixed bottom-[68px] right-3 md:bottom-5 md:right-5 z-[60] flex flex-col items-end gap-2.5 pointer-events-none">
        {/* Conversational Assistant Panel */}
        <AnimatePresence>
          {enabled && drawerOpen && (
            <motion.section
              aria-label="ভয়েস সহায়ক প্যানেল"
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.96 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="pointer-events-auto flex w-[calc(100vw-1.5rem)] max-w-[356px] max-h-[70vh] flex-col overflow-hidden rounded-2xl border border-cyan-400/40 bg-[#061332]/96 text-slate-100 shadow-[0_24px_60px_rgba(2,8,28,0.88)] backdrop-blur-xl"
            >
              {/* Clean Header */}
              <div className="flex items-center justify-between gap-2 border-b border-sky-400/20 px-4 py-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <AgentMascotSvg mood={currentMood} sizeClass="h-9 w-9 shrink-0" />
                  <div className="min-w-0">
                    <h2 className="truncate text-sm font-bold text-white leading-tight">
                      ভয়েস সহায়ক
                    </h2>
                    <p className="truncate text-[11px] text-cyan-200/80">
                      {roleSubtitle} · ফ্রি ভয়েস
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleMuted()}
                    title={muted ? 'ভয়েস সাউন্ড চালু করুন' : 'ভয়েস সাউন্ড মিউট করুন'}
                    aria-label={muted ? 'ভয়েস সাউন্ড চালু করুন' : 'ভয়েস সাউন্ড মিউট করুন'}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer"
                  >
                    {muted ? <VolumeX className="h-4 w-4 text-rose-300" /> : <Volume2 className="h-4 w-4 text-cyan-300" />}
                  </button>
                  {messages.length > 0 && (
                    <button
                      type="button"
                      disabled={Boolean(executingConfId)}
                      onClick={() => {
                        if (executingConfIdRef.current) return;
                        setMessages([]);
                        memoryRef.current = {};
                        setMicError(null);
                      }}
                      title="কথোপকথন মুছুন"
                      aria-label="কথোপকথন মুছুন"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => toggleEnabled(false)}
                    title="এজেন্ট বন্ধ করুন (ম্যানুয়াল মোড)"
                    aria-label="এজেন্ট বন্ধ করুন"
                    className="flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20 focus-visible:outline-2 focus-visible:outline-amber-300 cursor-pointer"
                  >
                    <Power className="h-3.5 w-3.5" />
                    <span>অফ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    title="ছোট করুন"
                    aria-label="ছোট করুন"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Conversation Thread */}
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-xs">
                {messages.length === 0 ? (
                  <div className="space-y-3 py-1">
                    <p className="text-[12.5px] leading-relaxed text-slate-200">
                      আসসালামু আলাইকুম{context.userName ? ` ${context.userName}` : ''}।{' '}
                      {context.role === 'citizen'
                        ? 'মাইক বাটনে চাপ দিয়ে বাংলায় প্রশ্ন করুন—আমি আপনার কার্ড, শিডিউল ও রেশন তথ্য জানিয়ে দেব।'
                        : 'মাইক বাটনে চাপ দিয়ে বাংলায় অর্ডার করুন—তথ্য দেখা, মেনু খোলা, ফর্ম পূরণ, রিপোর্ট ডাউনলোড এবং আপনার কনফার্মেশন নিয়ে নোটিশ, স্টক বা আবেদন আপডেট করে দেব।'}
                    </p>
                    <div className="space-y-1.5 border-t border-white/10 pt-2.5">
                      <p className="text-[11px] text-slate-400">নমুনা অর্ডার (চাপুন বা মুখে বলুন)</p>
                      <div className="grid grid-cols-1 gap-1.5">
                        {starterCommands.map((item) => (
                          <button
                            key={item.command}
                            type="button"
                            onClick={() => handleCommand(item.command)}
                            className="flex min-h-[36px] w-full items-center justify-between gap-2 rounded-lg border border-sky-400/25 bg-[#0A1D49]/80 px-3 py-1.5 text-left text-xs font-medium text-sky-100 hover:border-cyan-300/60 hover:bg-cyan-500/15 transition cursor-pointer"
                          >
                            <span className="truncate">{item.label}</span>
                            <MousePointerClick className="h-3.5 w-3.5 shrink-0 text-cyan-300/80" />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  messages.map((m) => {
                    const conf = m.confirmation;
                    const confStatus = m.confirmationStatus || 'pending';
                    const toneStyle = conf ? CONFIRM_TONE_CLASSES[conf.tone] : null;
                    const bubbleClass =
                      m.sender === 'user'
                        ? 'bg-cyan-500/25 text-white border border-cyan-400/35'
                        : m.resultTone === 'success'
                          ? 'bg-emerald-950/75 text-emerald-100 border border-emerald-400/45'
                          : m.resultTone === 'error'
                            ? 'bg-rose-950/75 text-rose-100 border border-rose-400/45'
                            : 'bg-[#0B1E4B]/95 text-slate-100 border border-sky-400/20';

                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[92%] rounded-xl px-3 py-2 leading-relaxed ${bubbleClass}`}
                        >
                          <p className="flex items-start gap-1.5 whitespace-pre-line">
                            {m.resultTone === 'success' && (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />
                            )}
                            {m.resultTone === 'error' && (
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
                            )}
                            <span>{m.text}</span>
                          </p>
                          {m.clickedLabel && (
                            <p className="mt-1.5 flex items-center gap-1 border-t border-white/10 pt-1 text-[10.5px] text-emerald-300">
                              <MousePointerClick className="h-3 w-3 shrink-0" />
                              <span>ক্লিক সম্পন্ন · {m.clickedLabel}</span>
                            </p>
                          )}
                        </div>

                        {conf && toneStyle && (
                          <div
                            className={`mt-2 w-[96%] rounded-xl border p-3 shadow-lg ${toneStyle.card}`}
                          >
                            <div className={`flex items-center gap-1.5 text-[11.5px] font-bold ${toneStyle.header}`}>
                              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{conf.title}</span>
                            </div>

                            {conf.details.length > 0 && (
                              <dl className="mt-2 space-y-1 border-t border-white/10 pt-2 text-[11px]">
                                {conf.details.map((row, idx) => (
                                  <div key={`${conf.id}_d_${idx}`} className="flex items-start justify-between gap-2">
                                    <dt className="shrink-0 text-slate-300/90">{row.label}:</dt>
                                    <dd className="text-right font-semibold text-white break-words">
                                      {row.value}
                                    </dd>
                                  </div>
                                ))}
                              </dl>
                            )}

                            <div className="mt-2.5 border-t border-white/10 pt-2">
                              {confStatus === 'pending' ? (
                                <div className="space-y-1.5">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={Boolean(executingConfId)}
                                      onClick={() => handleConfirmCard(conf)}
                                      className={`flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11.5px] font-bold transition disabled:opacity-50 cursor-pointer ${toneStyle.confirmBtn}`}
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                      <span className="truncate">{conf.confirmLabel || 'নিশ্চিত করুন'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(executingConfId)}
                                      onClick={() => handleCancelCard(conf)}
                                      className="flex min-h-[38px] shrink-0 items-center justify-center rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 text-[11.5px] font-semibold text-slate-200 hover:bg-white/15 disabled:opacity-50 transition cursor-pointer"
                                    >
                                      বাতিল
                                    </button>
                                  </div>
                                  <p className="text-center text-[10px] text-slate-300/80">
                                    বাটনে চাপুন অথবা মুখে &ldquo;হ্যাঁ&rdquo; / &ldquo;না&rdquo; বলুন
                                  </p>
                                </div>
                              ) : confStatus === 'running' ? (
                                <div className="flex min-h-[32px] items-center justify-center gap-1.5 text-[11px] font-semibold text-cyan-200">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  <span>সম্পন্ন হচ্ছে...</span>
                                </div>
                              ) : confStatus === 'confirmed' ? (
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                                  <span>নিশ্চিত ও সম্পন্ন</span>
                                </div>
                              ) : confStatus === 'cancelled' ? (
                                <div className="text-[11px] font-medium text-slate-400">
                                  বাতিল করা হয়েছে
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-300">
                                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                  <span>সম্পন্ন হয়নি</span>
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {m.options && m.options.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5 max-w-[95%]">
                            {m.options.map((opt) => (
                              <button
                                key={`${m.id}_${opt.command}`}
                                type="button"
                                disabled={Boolean(executingConfId)}
                                onClick={() => handleCommand(opt.command)}
                                className="min-h-[32px] rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-500/30 disabled:opacity-45 transition cursor-pointer"
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}

                {listening && (
                  <div className="rounded-xl border border-emerald-400/45 bg-emerald-500/10 px-3 py-2 text-emerald-100">
                    <p className="text-[10.5px] font-semibold text-emerald-300">
                      শুনছি ({speechLang === 'bn-BD' ? 'বাংলা' : 'English'})...
                    </p>
                    <p className="mt-0.5 text-xs text-white">
                      {interimText || 'এখন স্পষ্টভাবে কথা বলুন...'}
                    </p>
                  </div>
                )}

                {micError && (
                  <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                    {micError}
                  </div>
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Bottom Controls: Voice Push-to-Talk + Language + Fallback Text Input */}
              <div className="border-t border-sky-400/20 bg-[#050E26]/95 p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => (listening ? stopListening() : startListening())}
                    className={`flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer ${
                      listening
                        ? 'bg-emerald-500 text-[#031320] shadow-[0_0_24px_rgba(16,185,129,0.55)]'
                        : speechSupported
                          ? 'btn-3d-blue text-white'
                          : 'border border-slate-600 bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    {listening ? (
                      <>
                        <MicOff className="h-4 w-4" />
                        <span>শোনা থামান</span>
                      </>
                    ) : (
                      <>
                        <Mic className="h-4 w-4" />
                        <span>কথা বলুন (অডিও অর্ডার)</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = speechLang === 'bn-BD' ? 'en-US' : 'bn-BD';
                      setSpeechLang(next);
                      try {
                        localStorage.setItem(LANG_STORAGE_KEY, next);
                      } catch {
                        // ignore
                      }
                    }}
                    title="ভয়েস ভাষা পরিবর্তন করুন"
                    className="flex min-h-[42px] shrink-0 items-center justify-center rounded-xl border border-sky-400/35 bg-[#0A1C47] px-3 text-[11px] font-bold text-cyan-200 hover:border-cyan-300 cursor-pointer"
                  >
                    {speechLang === 'bn-BD' ? 'বাংলা' : 'EN'}
                  </button>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (inputText.trim()) handleCommand(inputText);
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    placeholder="অথবা এখানে লিখে অর্ডার দিন..."
                    className="h-10 flex-1 rounded-xl border border-sky-400/30 bg-[#0A1A42] px-3 text-xs text-white placeholder:text-slate-400 focus:border-cyan-300 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!inputText.trim()}
                    aria-label="পাঠান"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-cyan-400/45 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/35 disabled:opacity-40 cursor-pointer"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>

                <p className="text-center text-[10px] text-slate-400">
                  {context.role === 'citizen'
                    ? 'নিরাপদ নাগরিক সহায়ক · ১০০% ফ্রি (API খরচ নেই)'
                    : 'কনফার্মেশনসহ অ্যাকশন চালু · ১০০% ফ্রি (API খরচ নেই)'}
                </p>
              </div>
            </motion.section>
          )}
        </AnimatePresence>

        {/* Transient status hint bubble */}
        <AnimatePresence>
          {enabled && !drawerOpen && bubbleHint && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className="pointer-events-none rounded-xl border border-cyan-400/40 bg-[#061538]/95 px-3 py-1.5 text-[11px] font-medium text-cyan-100 shadow-lg backdrop-blur-md"
            >
              {bubbleHint}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Character Dock (shown on non-hero tabs OR intermediate/other screen sizes outside mobile & computer) */}
        {!portalTarget && (
          enabled ? (
            <div className={`pointer-events-auto flex items-center gap-1.5 ${flight ? 'opacity-0' : 'opacity-100'} transition-opacity duration-150`}>
              {/* Quick One-Tap Mic shortcut when drawer is closed */}
              {!drawerOpen && speechSupported && (
                <button
                  type="button"
                  onClick={startListening}
                  title="সরাসরি মুখে অর্ডার দিন"
                  aria-label="সরাসরি মুখে অর্ডার দিন"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-emerald-400/50 bg-[#071A42]/92 text-emerald-300 shadow-[0_8px_22px_rgba(2,8,28,0.65)] backdrop-blur-md hover:bg-emerald-500/20 hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-300 cursor-pointer"
                >
                  <Mic className="h-4 w-4" />
                </button>
              )}

              {/* Quick Power OFF toggle right beside character */}
              {!drawerOpen && (
                <button
                  type="button"
                  onClick={() => toggleEnabled(false)}
                  title="ভয়েস সহায়ক বন্ধ করুন (ম্যানুয়াল মোড)"
                  aria-label="ভয়েস সহায়ক বন্ধ করুন"
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-600/70 bg-[#06122E]/90 text-slate-300 shadow-md backdrop-blur-md hover:border-amber-400/60 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-amber-300 cursor-pointer"
                >
                  <Power className="h-3.5 w-3.5" />
                </button>
              )}

              {/* Animated Floating Character Button */}
              <button
                ref={dockBtnRef}
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-label={drawerOpen ? 'ভয়েস সহায়ক বন্ধ করুন' : 'ভয়েস সহায়ক খুলুন'}
                title="ভয়েস সহায়ক — কথা বলতে বা চ্যাট করতে ক্লিক করুন"
                className={`group relative flex h-14 w-14 items-center justify-center rounded-full border bg-[#061538]/92 shadow-[0_12px_30px_rgba(6,182,212,0.38)] backdrop-blur-md transition-transform hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer ${
                  listening
                    ? 'border-emerald-400 ring-4 ring-emerald-400/25'
                    : 'border-cyan-400/60 hover:border-cyan-300'
                }`}
              >
                <span className={listening || speaking ? '' : 'agent-float'}>
                  <AgentMascotSvg mood={currentMood} sizeClass="h-12 w-12" />
                </span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => toggleEnabled(true)}
              title="ভয়েস সহায়ক চালু করুন"
              aria-label="ভয়েস সহায়ক চালু করুন"
              className="pointer-events-auto flex min-h-[40px] items-center gap-2 rounded-full border border-slate-600/70 bg-[#06122E]/88 px-3 py-1.5 text-[11px] font-semibold text-slate-300 shadow-lg backdrop-blur-md hover:border-cyan-400/60 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300 cursor-pointer transition"
            >
              <AgentMascotSvg mood="off" sizeClass="h-6 w-6" />
              <span>সহায়ক চালু করুন</span>
            </button>
          )
        )}
      </div>

      {/* Hero-Banner Dedicated AI Bot Dock + Side-by-Side On/Off & Mic Controls (Computer & Mobile Overview) */}
      {portalTarget &&
        createPortal(
          <div className="voice-agent-no-print pointer-events-auto flex items-center gap-2 lg:gap-2.5">
            {/* Dedicated AI Bot Home Pad */}
            <button
              ref={dockBtnRef}
              type="button"
              onClick={() => {
                if (!enabled) {
                  toggleEnabled(true);
                  setDrawerOpen(true);
                } else {
                  setDrawerOpen((v) => !v);
                }
              }}
              aria-label={
                !enabled
                  ? 'ভয়েস সহায়ক চালু করুন'
                  : drawerOpen
                    ? 'ভয়েস সহায়ক বন্ধ করুন'
                    : 'ভয়েস সহায়ক খুলুন'
              }
              title={
                !enabled
                  ? 'ভয়েস সহায়ক বন্ধ আছে — চালু করতে ক্লিক করুন'
                  : 'ভয়েস সহায়ক — কথা বলতে বা চ্যাট করতে ক্লিক করুন'
              }
              className={`group relative flex h-[52px] w-[52px] lg:h-[58px] lg:w-[58px] shrink-0 items-center justify-center rounded-full border backdrop-blur-md transition-all duration-200 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-cyan-200 cursor-pointer ${
                !enabled
                  ? 'border-white/25 bg-[#04122F]/55 shadow-[inset_0_2px_10px_rgba(2,8,24,0.65)]'
                  : listening
                    ? 'border-emerald-300 bg-[#041838]/85 ring-4 ring-emerald-300/35 shadow-[0_0_26px_rgba(52,211,153,0.6),inset_0_1px_10px_rgba(167,243,208,0.3)]'
                    : drawerOpen
                      ? 'border-cyan-200 bg-[#05183C]/88 ring-2 ring-cyan-200/40 shadow-[0_8px_24px_rgba(3,14,42,0.55),inset_0_1px_10px_rgba(165,243,252,0.35)]'
                      : 'border-cyan-200/60 bg-[#041332]/72 shadow-[0_8px_22px_rgba(3,14,42,0.45),inset_0_1px_10px_rgba(103,232,249,0.28)] hover:border-white/85'
              }`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute bottom-1.5 h-1.5 w-7 rounded-full blur-[2px] transition-opacity ${
                  !enabled
                    ? 'bg-slate-400/20'
                    : listening
                      ? 'bg-emerald-300/80'
                      : flight
                        ? 'bg-cyan-300/65'
                        : 'bg-cyan-300/45'
                }`}
              />
              <span
                className={`relative z-10 transition-opacity duration-150 ${
                  flight ? 'opacity-0' : 'opacity-100'
                } ${enabled && !listening && !speaking ? 'agent-float' : ''}`}
              >
                <AgentMascotSvg
                  mood={currentMood}
                  sizeClass="h-[42px] w-[42px] lg:h-[48px] lg:w-[48px]"
                />
              </span>
            </button>

            {/* Side-by-Side On/Off & Microphone Control Capsule */}
            <div
              role="group"
              aria-label="ভয়েস সহায়ক নিয়ন্ত্রণ"
              className="flex items-center gap-1 rounded-full border border-white/30 bg-[#04122F]/58 p-1 shadow-[0_6px_18px_rgba(2,10,30,0.38)] backdrop-blur-md shrink-0"
            >
              <button
                type="button"
                onClick={() => toggleEnabled(!enabled)}
                aria-pressed={enabled}
                title={enabled ? 'এআই বট বন্ধ করুন (অফ)' : 'এআই বট চালু করুন (অন)'}
                aria-label={enabled ? 'এআই বট বন্ধ করুন' : 'এআই বট চালু করুন'}
                className={`flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-full border transition-all focus-visible:outline-2 focus-visible:outline-white cursor-pointer ${
                  enabled
                    ? 'border-emerald-300/70 bg-emerald-400/25 text-emerald-100 hover:border-amber-300/80 hover:bg-amber-400/25 hover:text-amber-100'
                    : 'border-slate-400/45 bg-slate-900/70 text-slate-300 hover:border-emerald-300/70 hover:bg-emerald-500/25 hover:text-emerald-100'
                }`}
              >
                <Power className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
              </button>

              <button
                type="button"
                disabled={!enabled}
                onClick={() => (listening ? stopListening() : startListening())}
                title={
                  !enabled
                    ? 'আগে অন/অফ বাটন দিয়ে সহায়ক চালু করুন'
                    : listening
                      ? 'শোনা থামান'
                      : speechSupported
                        ? 'মাইক্রোফোন — সরাসরি বাংলায় অর্ডার দিন'
                        : 'ভয়েস সহায়ক খুলুন ও লিখে অর্ডার দিন'
                }
                aria-label={listening ? 'শোনা থামান' : 'মাইক্রোফোন চালু করুন'}
                className={`flex h-8 w-8 lg:h-9 lg:w-9 items-center justify-center rounded-full border transition-all focus-visible:outline-2 focus-visible:outline-white ${
                  !enabled
                    ? 'border-white/15 bg-slate-900/45 text-slate-400/70 opacity-45 cursor-not-allowed'
                    : listening
                      ? 'border-emerald-200 bg-emerald-400 text-[#031320] shadow-[0_0_16px_rgba(52,211,153,0.85)] cursor-pointer'
                      : 'border-cyan-200/65 bg-cyan-400/25 text-white hover:bg-cyan-400/45 hover:border-white cursor-pointer'
                }`}
              >
                {listening ? (
                  <MicOff className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
                ) : (
                  <Mic className="h-3.5 w-3.5 lg:h-4 lg:w-4" />
                )}
              </button>
            </div>
          </div>,
          portalTarget
        )}
    </div>
  );
};
