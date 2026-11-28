import { useLang } from '../i18n';

export default function VisionGearFallback({ onRetry }: { onRetry?: () => void }) {
  const { tr } = useLang();
  return (
    <div className="vision-gear-fallback">
      <div
        className="vision-gear-fallback-art"
        role="img"
        aria-label={tr('Ilustração estática do capacete NerveGear', 'Static illustration of the NerveGear helmet')}
      >
        <svg viewBox="0 0 320 300" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="ng-shell" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#9daccc" />
              <stop offset="0.48" stopColor="#607193" />
              <stop offset="1" stopColor="#39445f" />
            </linearGradient>
            <linearGradient id="ng-glass" x1="0" x2="1">
              <stop offset="0" stopColor="#bceeff" stopOpacity="0.88" />
              <stop offset="1" stopColor="#327da9" stopOpacity="0.78" />
            </linearGradient>
          </defs>
          <ellipse cx="160" cy="260" rx="92" ry="17" fill="#1b2030" opacity="0.16" />
          <path d="M72 106 C82 42 130 18 164 20 C218 23 254 70 249 137 L235 207 C221 250 183 267 151 263 C112 258 77 230 69 181 Z" fill="url(#ng-shell)" />
          <path d="M91 119 C105 90 132 78 166 80 C205 82 226 105 227 141 C228 181 205 218 165 224 C123 230 93 202 88 160 C86 144 87 130 91 119 Z" fill="#101827" />
          <path d="M101 126 C116 99 141 90 169 92 C200 94 217 113 217 143 C217 174 198 204 166 210 C132 216 105 192 100 157 C98 144 98 134 101 126 Z" fill="url(#ng-glass)" />
          <path d="M91 119 C105 90 132 78 166 80 C205 82 226 105 227 141 C228 181 205 218 165 224 C123 230 93 202 88 160 C86 144 87 130 91 119 Z" fill="none" stroke="#64172b" strokeWidth="10" strokeLinejoin="round" />
          <path d="M75 139 L69 181 C77 230 112 258 151 263 L153 235 C119 231 96 207 91 170 Z" fill="#303b58" opacity="0.7" />
          <path d="M164 20 C218 23 254 70 249 137 L232 129 C226 78 198 48 153 43 Z" fill="#aebad2" opacity="0.44" />
          <path d="M142 244 C139 259 132 270 119 279" fill="none" stroke="#52617e" strokeWidth="10" strokeLinecap="round" />
          <g fill="#09101d">
            <circle cx="218" cy="111" r="8" /><circle cx="223" cy="135" r="8" /><circle cx="224" cy="159" r="8" />
          </g>
          <circle cx="218" cy="111" r="4" fill="#d8322a" /><circle cx="223" cy="135" r="4" fill="#35c768" /><circle cx="224" cy="159" r="4" fill="#2f9dff" />
          <text x="111" y="70" fill="#101827" fontFamily="monospace" fontSize="24" fontWeight="700">NVG</text>
          <text x="108" y="86" fill="#101827" fontFamily="monospace" fontSize="8" letterSpacing="2">NERVEGEAR</text>
        </svg>
      </div>
      <p className="vision-gear-fallback-note">{tr('modelo 3D indisponível neste navegador', '3D model unavailable in this browser')}</p>
      {onRetry ? (
        <button type="button" className="vision-gear-retry" onClick={onRetry}>
          {tr('Tentar novamente', 'Try again')}
        </button>
      ) : null}
    </div>
  );
}
