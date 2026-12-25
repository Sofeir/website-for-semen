import type { ComponentProps } from 'react';
import { normalizeCartridgeModel } from '@sd/shared';
import { useCartridgeModels } from '@/api/queries';
import { cx } from '@/ui/Button';
import { Input, formStyles } from '@/ui/Form';

/**
 * Поле «Модель картриджа»: сразу превращает ввод в заглавные английские буквы без пробелов (русская раскладка переводится по клавишам:
 * «са259ф» станет CF259A). Под полем модели, которые у этой организации уже проходили: нажатие подставляет модель.
 */
export function CartridgeModelInput({
  value,
  onChange,
  clientId,
  type,
  ...rest
}: { value: string; onChange: (v: string) => void; clientId?: number | null; type?: string } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange'>) {
  const models = useCartridgeModels(clientId ?? null, type);
  const list = (models.data ?? []).slice(0, 10);
  return (
    <div className="stack" style={{ gap: 'var(--s-2)' }}>
      <Input
        {...rest}
        value={value}
        onChange={(e) => onChange(normalizeCartridgeModel(e.target.value))}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={60}
      />
      {list.length > 0 && (
        <div className={formStyles.chips} role="group" aria-label="Модели, которые уже были у этой организации">
          {list.map((m) => (
            <button
              type="button"
              key={m.model}
              className={cx(formStyles.chip, value === m.model && formStyles.chipOn)}
              aria-pressed={value === m.model}
              onClick={() => onChange(m.model)}
            >
              {m.model}
              {m.count > 0 ? `, ${m.count} шт` : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
