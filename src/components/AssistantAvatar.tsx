import React, { useEffect, useRef, useState } from 'react';

export type AssistantAvatarId = 'nexo-bot' | 'sofia' | 'lucas' | 'coruja' | 'gato' | 'orb';

export type AvatarMood = 'idle' | 'listening' | 'thinking' | 'speaking' | 'happy';

export interface AssistantAvatarPreset {
  id: AssistantAvatarId;
  label: string;
  subtitle: string;
  accentHex: string;
}

export const ASSISTANT_AVATARS: AssistantAvatarPreset[] = [
  {
    id: 'nexo-bot',
    label: 'Nexo Bot',
    subtitle: 'Robô financeiro futurista',
    accentHex: '#3B82F6',
  },
  {
    id: 'sofia',
    label: 'Sofia',
    subtitle: 'Consultora financeira',
    accentHex: '#EC4899',
  },
  {
    id: 'lucas',
    label: 'Lucas',
    subtitle: 'Estrategista de finanças',
    accentHex: '#10B981',
  },
  {
    id: 'coruja',
    label: 'Coruja Sábia',
    subtitle: 'Guardiã do orçamento',
    accentHex: '#F59E0B',
  },
  {
    id: 'gato',
    label: 'Gato Nexo',
    subtitle: 'Companheiro ágil',
    accentHex: '#8B5CF6',
  },
  {
    id: 'orb',
    label: 'Orbe IA',
    subtitle: 'Núcleo holográfico',
    accentHex: '#06B6D4',
  },
];

export function resolveAvatarId(raw?: string): AssistantAvatarId {
  const found = ASSISTANT_AVATARS.find((a) => a.id === raw);
  return found ? found.id : 'nexo-bot';
}

interface AssistantAvatarProps {
  avatarId?: string;
  mood?: AvatarMood;
  size?: 'sm' | 'md' | 'lg';
  interactive?: boolean;
  onClick?: () => void;
  title?: string;
}

export function AssistantAvatar({
  avatarId,
  mood = 'idle',
  size = 'md',
  interactive = false,
  onClick,
  title,
}: AssistantAvatarProps) {
  const resolved = resolveAvatarId(avatarId);
  const preset = ASSISTANT_AVATARS.find((a) => a.id === resolved) || ASSISTANT_AVATARS[0];

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [gaze, setGaze] = useState({ x: 0, y: 0 });
  const [blinking, setBlinking] = useState(false);
  const [speakFrame, setSpeakFrame] = useState(0);

  // Natural blinking loop
  useEffect(() => {
    let blinkTimeout: ReturnType<typeof setTimeout> | undefined;
    const interval = setInterval(() => {
      setBlinking(true);
      blinkTimeout = setTimeout(() => setBlinking(false), 140);
    }, 3400);
    return () => {
      clearInterval(interval);
      if (blinkTimeout) clearTimeout(blinkTimeout);
    };
  }, []);

  // Mouth / waveform animation when speaking or thinking
  useEffect(() => {
    if (mood !== 'speaking' && mood !== 'thinking') {
      setSpeakFrame(0);
      return;
    }
    const interval = setInterval(() => {
      setSpeakFrame((f) => (f + 1) % 4);
    }, 170);
    return () => clearInterval(interval);
  }, [mood]);

  // Subtle eye tracking toward pointer when interactive
  useEffect(() => {
    if (!interactive) return;
    const handleMouseMove = (e: MouseEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = (e.clientX - cx) / 260;
      const dy = (e.clientY - cy) / 260;
      const clampedX = Math.max(-2.6, Math.min(2.6, dx * 2.6));
      const clampedY = Math.max(-2.2, Math.min(2.2, dy * 2.2));
      setGaze({ x: clampedX, y: clampedY });
    };
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, [interactive]);

  const effectiveGaze =
    mood === 'listening'
      ? { x: 0, y: 1.8 }
      : mood === 'thinking'
      ? { x: speakFrame % 2 === 0 ? -1.8 : 1.8, y: -1.4 }
      : gaze;

  const sizeClass =
    size === 'sm' ? 'w-8 h-8' : size === 'lg' ? 'w-20 h-20' : 'w-11 h-11';

  const ringClass =
    mood === 'thinking'
      ? 'ring-2 ring-indigo-400/80 animate-pulse'
      : mood === 'speaking'
      ? 'ring-2 ring-blue-400/80'
      : mood === 'happy'
      ? 'ring-2 ring-emerald-400/80'
      : mood === 'listening'
      ? 'ring-2 ring-sky-400/60'
      : 'ring-1 ring-slate-700/80';

  const scaleMotion =
    mood === 'happy'
      ? 'scale-105'
      : mood === 'speaking'
      ? speakFrame % 2 === 0
        ? 'scale-[1.03]'
        : 'scale-100'
      : '';

  const eyeScaleY = blinking ? 0.14 : mood === 'happy' ? 0.72 : 1;

  const renderMouth = (cx: number, cy: number, stroke = '#FFFFFF') => {
    if (mood === 'speaking') {
      const openHeights = [2.5, 5.5, 3.5, 6];
      const h = openHeights[speakFrame % openHeights.length];
      return (
        <ellipse
          cx={cx}
          cy={cy + 1}
          rx={5.5}
          ry={h}
          fill={stroke}
          opacity={0.95}
        />
      );
    }
    if (mood === 'thinking') {
      const offset = speakFrame % 2 === 0 ? -1 : 1;
      return (
        <path
          d={`M${cx - 6} ${cy + offset} Q${cx} ${cy - offset} ${cx + 6} ${cy + offset}`}
          stroke={stroke}
          strokeWidth="2.4"
          strokeLinecap="round"
          fill="none"
        />
      );
    }
    if (mood === 'happy') {
      return (
        <path
          d={`M${cx - 8} ${cy - 1} Q${cx} ${cy + 8} ${cx + 8} ${cy - 1}`}
          stroke={stroke}
          strokeWidth="2.6"
          strokeLinecap="round"
          fill="none"
        />
      );
    }
    if (mood === 'listening') {
      return <circle cx={cx} cy={cy + 1} r={2.8} fill={stroke} opacity={0.9} />;
    }
    return (
      <path
        d={`M${cx - 6} ${cy} Q${cx} ${cy + 4.5} ${cx + 6} ${cy}`}
        stroke={stroke}
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
    );
  };

  const renderFaceSvg = () => {
    switch (resolved) {
      case 'nexo-bot':
        return (
          <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
            <rect width="80" height="80" rx="22" fill="#0F172A" />
            {/* Antenna */}
            <line x1="40" y1="8" x2="40" y2="18" stroke="#60A5FA" strokeWidth="3" strokeLinecap="round" />
            <circle
              cx="40"
              cy="8"
              r="3.8"
              fill={mood === 'thinking' ? '#FBBF24' : mood === 'happy' ? '#34D399' : '#60A5FA'}
            />
            {/* Ears */}
            <rect x="10" y="34" width="6" height="16" rx="3" fill="#2563EB" />
            <rect x="64" y="34" width="6" height="16" rx="3" fill="#2563EB" />
            {/* Head */}
            <rect x="16" y="18" width="48" height="48" rx="15" fill="#1E293B" stroke="#3B82F6" strokeWidth="2.5" />
            {/* Visor */}
            <rect x="22" y="27" width="36" height="20" rx="9" fill="#0B1120" />
            {/* Eyes */}
            <g transform={`translate(${effectiveGaze.x}, ${effectiveGaze.y})`}>
              <ellipse cx="32" cy="37" rx="4.2" ry={4.8 * eyeScaleY} fill="#38BDF8" />
              <ellipse cx="48" cy="37" rx="4.2" ry={4.8 * eyeScaleY} fill="#38BDF8" />
              {!blinking && (
                <>
                  <circle cx="33.2" cy="35.5" r="1.3" fill="#E0F2FE" />
                  <circle cx="49.2" cy="35.5" r="1.3" fill="#E0F2FE" />
                </>
              )}
            </g>
            {/* Mouth */}
            {renderMouth(40, 56, '#60A5FA')}
          </svg>
        );

      case 'sofia':
        return (
          <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
            <rect width="80" height="80" rx="22" fill="#1E1B4B" />
            {/* Shoulders */}
            <path d="M16 80 C16 64, 64 64, 64 80 Z" fill="#DB2777" />
            {/* Hair back */}
            <ellipse cx="40" cy="36" rx="24" ry="25" fill="#312E81" />
            {/* Face */}
            <circle cx="40" cy="40" r="18" fill="#FCD5B5" />
            {/* Hair bangs */}
            <path d="M22 36 C24 20, 56 20, 58 36 C50 28, 30 28, 22 36 Z" fill="#1E1B4B" />
            {/* Glasses / Eyes */}
            <g transform={`translate(${effectiveGaze.x * 0.8}, ${effectiveGaze.y * 0.8})`}>
              <circle cx="33" cy="40" r="5.5" fill="none" stroke="#312E81" strokeWidth="1.6" />
              <circle cx="47" cy="40" r="5.5" fill="none" stroke="#312E81" strokeWidth="1.6" />
              <line x1="38.5" y1="40" x2="41.5" y2="40" stroke="#312E81" strokeWidth="1.6" />
              <ellipse cx="33" cy="40" rx="2.3" ry={2.7 * eyeScaleY} fill="#1E293B" />
              <ellipse cx="47" cy="40" rx="2.3" ry={2.7 * eyeScaleY} fill="#1E293B" />
            </g>
            {/* Cheeks */}
            <circle cx="28" cy="46" r="2.6" fill="#F472B6" opacity="0.35" />
            <circle cx="52" cy="46" r="2.6" fill="#F472B6" opacity="0.35" />
            {renderMouth(40, 50, '#9D174D')}
          </svg>
        );

      case 'lucas':
        return (
          <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
            <rect width="80" height="80" rx="22" fill="#064E3B" />
            {/* Shoulders / Blazer */}
            <path d="M16 80 C16 63, 64 63, 64 80 Z" fill="#0F172A" />
            <path d="M34 65 L40 76 L46 65 Z" fill="#10B981" />
            {/* Head */}
            <circle cx="40" cy="39" r="18" fill="#F3C6A5" />
            {/* Hair */}
            <path d="M22 35 C22 18, 58 17, 58 34 C50 26, 29 26, 22 35 Z" fill="#0F172A" />
            {/* Brows & Eyes */}
            <g transform={`translate(${effectiveGaze.x * 0.8}, ${effectiveGaze.y * 0.8})`}>
              <line x1="29" y1="34" x2="36" y2="33.5" stroke="#0F172A" strokeWidth="1.8" strokeLinecap="round" />
              <line x1="44" y1="33.5" x2="51" y2="34" stroke="#0F172A" strokeWidth="1.8" strokeLinecap="round" />
              <ellipse cx="33" cy="39" rx="2.5" ry={2.8 * eyeScaleY} fill="#0F172A" />
              <ellipse cx="47" cy="39" rx="2.5" ry={2.8 * eyeScaleY} fill="#0F172A" />
            </g>
            {renderMouth(40, 49, '#7C2D12')}
          </svg>
        );

      case 'coruja':
        return (
          <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
            <rect width="80" height="80" rx="22" fill="#1C1917" />
            {/* Owl Crest */}
            <polygon points="18,22 30,28 24,38" fill="#D97706" />
            <polygon points="62,22 50,28 56,38" fill="#D97706" />
            {/* Body */}
            <ellipse cx="40" cy="46" rx="24" ry="26" fill="#B45309" />
            <ellipse cx="40" cy="54" rx="15" ry="15" fill="#FDE68A" />
            {/* Eye Circles */}
            <circle cx="31" cy="38" r="10.5" fill="#FEF3C7" />
            <circle cx="49" cy="38" r="10.5" fill="#FEF3C7" />
            <g transform={`translate(${effectiveGaze.x}, ${effectiveGaze.y})`}>
              <ellipse cx="31" cy="38" rx="4.5" ry={5 * eyeScaleY} fill="#0F172A" />
              <ellipse cx="49" cy="38" rx="4.5" ry={5 * eyeScaleY} fill="#0F172A" />
              {!blinking && (
                <>
                  <circle cx="32.5" cy="36.2" r="1.5" fill="#FFFFFF" />
                  <circle cx="50.5" cy="36.2" r="1.5" fill="#FFFFFF" />
                </>
              )}
            </g>
            {/* Beak */}
            <polygon
              points={
                mood === 'speaking' && speakFrame % 2 === 1
                  ? '36,46 44,46 40,56'
                  : '36,46 44,46 40,52'
              }
              fill="#F59E0B"
            />
          </svg>
        );

      case 'gato':
        return (
          <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
            <rect width="80" height="80" rx="22" fill="#1E1B4B" />
            {/* Cat Ears */}
            <polygon points="18,36 22,14 36,26" fill="#6D28D9" />
            <polygon points="62,36 58,14 44,26" fill="#6D28D9" />
            <polygon points="22,33 24,19 33,26" fill="#C4B5FD" />
            <polygon points="58,33 56,19 47,26" fill="#C4B5FD" />
            {/* Head */}
            <ellipse cx="40" cy="45" rx="23" ry="20" fill="#7C3AED" />
            {/* Eyes */}
            <g transform={`translate(${effectiveGaze.x}, ${effectiveGaze.y})`}>
              <ellipse cx="31" cy="42" rx="4" ry={4.6 * eyeScaleY} fill="#FEF08A" />
              <ellipse cx="49" cy="42" rx="4" ry={4.6 * eyeScaleY} fill="#FEF08A" />
              {!blinking && (
                <>
                  <ellipse cx="31" cy="42" rx="1.6" ry="3.2" fill="#0F172A" />
                  <ellipse cx="49" cy="42" rx="1.6" ry="3.2" fill="#0F172A" />
                </>
              )}
            </g>
            {/* Whiskers */}
            <line x1="12" y1="46" x2="24" y2="48" stroke="#DDD6FE" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="12" y1="52" x2="24" y2="51" stroke="#DDD6FE" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="68" y1="46" x2="56" y2="48" stroke="#DDD6FE" strokeWidth="1.5" strokeLinecap="round" />
            <line x1="68" y1="52" x2="56" y2="51" stroke="#DDD6FE" strokeWidth="1.5" strokeLinecap="round" />
            {/* Nose + Mouth */}
            <polygon points="37,49 43,49 40,52" fill="#F472B6" />
            {renderMouth(40, 56, '#F5F3FF')}
          </svg>
        );

      case 'orb':
      default:
        return (
          <svg viewBox="0 0 80 80" className="w-full h-full" aria-hidden="true">
            <rect width="80" height="80" rx="22" fill="#082F49" />
            <circle cx="40" cy="40" r="26" fill="#0E7490" opacity="0.45" />
            <circle
              cx="40"
              cy="40"
              r={mood === 'speaking' ? 20 + (speakFrame % 2) * 2 : 20}
              fill="#0284C7"
            />
            <circle cx="40" cy="40" r="14" fill="#0B1120" />
            {/* Glowing Core Eye + Wave */}
            <g transform={`translate(${effectiveGaze.x}, ${effectiveGaze.y})`}>
              <ellipse
                cx="40"
                cy="40"
                rx={mood === 'speaking' ? 6 + (speakFrame % 3) : 6.5}
                ry={6.5 * eyeScaleY}
                fill="#22D3EE"
              />
              {!blinking && <circle cx="42" cy="38" r="2" fill="#ECFEFF" />}
            </g>
          </svg>
        );
    }
  };

  const Wrapper = interactive ? 'button' : 'div';

  return (
    <div ref={containerRef} className="inline-flex shrink-0">
      <Wrapper
        {...(interactive ? { type: 'button' as const, onClick, title } : {})}
        className={`relative ${sizeClass} rounded-2xl overflow-hidden bg-[#0B1120] transition-transform duration-200 ${ringClass} ${scaleMotion} ${
          interactive ? 'cursor-pointer hover:scale-105 focus:outline-none' : ''
        }`}
        aria-label={title || `Avatar ${preset.label}`}
      >
        {renderFaceSvg()}
      </Wrapper>
    </div>
  );
}
