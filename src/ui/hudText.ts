import type { Sport } from './GameCanvas';
import type { Bilingual } from '../i18n';

export const HUD_TEXT: Record<Sport, { score: Bilingual; speed: Bilingual; controls: Bilingual }> = {
  track: {
    score: { pt: 'PONTOS', en: 'SCORE' },
    speed: { pt: 'RITMO', en: 'PACE' },
    controls: {
      pt: '← → trocar raia  ·  ↑ / espaço saltar  ·  ↓ andar / correr / parar',
      en: '← → change lanes  ·  ↑ / Space jump  ·  ↓ walk / run / stop',
    },
  },
  athletics: {
    score: { pt: 'TEMPO', en: 'TIME' },
    speed: { pt: 'INTENSIDADE', en: 'EFFORT' },
    controls: { pt: 'corra no lugar, mexendo os braços', en: 'run in place and swing your arms' },
  },
  tennis: {
    score: { pt: 'PONTOS', en: 'POINTS' },
    speed: { pt: 'MIRA', en: 'AIM' },
    controls: {
      pt: 'raquetada no tempo da bola: cedo cruza, tarde vai reto',
      en: 'time your swing to the ball: early goes cross-court, late goes down the line',
    },
  },
  boxing: {
    score: { pt: 'HP', en: 'HP' },
    speed: { pt: 'RITMO', en: 'PACE' },
    controls: {
      pt: 'soque para a frente, levante a guarda, incline o corpo ou agache para esquivar',
      en: 'punch forward, raise your guard, lean or duck to dodge',
    },
  },
};
export const BOXING_TRAINING_CONTROLS: Record<'bag' | 'dodge', Bilingual> = {
  bag: { pt: 'soque no ritmo do saco', en: 'punch in rhythm with the bag' },
  dodge: {
    pt: 'incline o corpo para o lado e segure para circular',
    en: 'lean to the side, and hold the lean to circle',
  },
} as const;
