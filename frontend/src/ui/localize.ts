import { language } from './language.ts';
export function localize(en: string, ru: string) {
  return language() === 'ru' ? ru : en;
}
