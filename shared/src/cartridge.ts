/** Русские буквы на тех же клавишах, что английские (ЙЦУКЕН → QWERTY): набрали «са259ф» на русской раскладке, получится CF259A. */
const RU_TO_EN: Record<string, string> = {
  й: 'q', ц: 'w', у: 'e', к: 'r', е: 't', н: 'y', г: 'u', ш: 'i', щ: 'o', з: 'p',
  ф: 'a', ы: 's', в: 'd', а: 'f', п: 'g', р: 'h', о: 'j', л: 'k', д: 'l',
  я: 'z', ч: 'x', с: 'c', м: 'v', и: 'b', т: 'n', ь: 'm',
};

/** Типы техники с упрощённым приёмом (модель, количество, что сделали): картриджи и драм-юниты. */
export const DRUM_UNIT_TYPE = 'Drum Unit';
export const CARTRIDGE_TYPES: readonly string[] = ['Картридж', DRUM_UNIT_TYPE];
export const isCartridgeType = (name: string | null | undefined) => CARTRIDGE_TYPES.includes(name ?? '');

/** Модель картриджа: только заглавные английские буквы и цифры (и - . /), без пробелов. */
export const CARTRIDGE_MODEL_RE = /^[A-Z0-9][A-Z0-9\-./]*$/;
export const CARTRIDGE_MODEL_MESSAGE = 'Модель картриджа: только заглавные английские буквы и цифры, без пробелов';

export function normalizeCartridgeModel(value: string): string {
  return value
    .replace(/\s+/g, '')
    .replace(/[а-яё]/gi, (ch) => RU_TO_EN[ch.toLowerCase()] ?? ch)
    .toUpperCase();
}
