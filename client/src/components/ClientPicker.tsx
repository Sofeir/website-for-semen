import { Fragment, useState } from 'react';
import { Building2, GitBranch, Phone, Search, UserPlus, UserRound, X } from 'lucide-react';
import { formatPhone, type Client, type ClientKind, type ContactHit } from '@sd/shared';
import { api } from '@/api/http';
import { useClients, useContactSearch } from '@/api/queries';
import { useToast } from '@/ui/Toast';
import { useDebounced } from '@/lib/hooks';
import { Button, IconButton } from '@/ui/Button';
import { Input } from '@/ui/Form';
import s from './ClientPicker.module.css';

/**
 * Поиск клиента для формы приёма. Пишут телефон, имя или ИНН —
 * если клиента нет, сразу предлагаем создать с тем, что уже набрано.
 */
export function ClientPicker({
  kind,
  selected,
  onSelect,
  onCreateNew,
  invalid,
}: {
  kind: ClientKind;
  selected: Client | null;
  /** Второй аргумент: выбран филиал организации. */
  onSelect: (c: Client | null, branchId?: number) => void;
  onCreateNew: (prefill: { name?: string; phone?: string; inn?: string }) => void;
  invalid?: boolean;
}) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 200);
  const clients = useClients({ q: dq, kind, limit: 8 }, dq.length >= 2);
  const toast = useToast();
  // Сотрудник организации сдаёт личную технику: находим его среди людей организаций, второй раз не заводим
  const people = useContactSearch(dq, kind === 'person');
  const pickPerson = async (c: ContactHit) => {
    try {
      const r = await api.post<{ id: number }>(`/contacts/${c.id}/person`);
      onSelect(await api.get<Client>(`/clients/${r.id}`));
    } catch {
      toast.error('Не получилось открыть карточку', 'Попробуйте ещё раз');
    }
  };

  if (selected) {
    return (
      <div className={s.selected}>
        <span className={s.icon}>{selected.kind === 'legal' ? <Building2 aria-hidden /> : <UserRound aria-hidden />}</span>
        <div className={s.selMain}>
          <b>{selected.name}</b>
          <span>
            {[formatPhone(selected.phone), selected.contactPerson, selected.inn && `ИНН ${selected.inn}`]
              .filter(Boolean)
              .join(', ')}
          </span>
        </div>
        <IconButton label="Выбрать другого клиента" onClick={() => onSelect(null)}>
          <X />
        </IconButton>
      </div>
    );
  }

  const digits = q.replace(/\D/g, '');
  const looksLikePhone = digits.length >= 5 && digits.length / q.replace(/\s/g, '').length > 0.7;
  const prefill =
    kind === 'legal' && /^\d{10,12}$/.test(digits) && digits.length === q.trim().length
      ? { inn: digits }
      : looksLikePhone
        ? { phone: q.trim() }
        : { name: q.trim() };

  const items = clients.data?.items ?? [];
  return (
    <div className={s.wrap}>
      <Input
        icon={<Search aria-hidden />}
        type="search"
        inputMode="search"
        autoComplete="off"
        placeholder={kind === 'legal' ? 'Название, ИНН или телефон' : 'Телефон или имя'}
        aria-label="Найти клиента"
        aria-invalid={invalid}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        data-autofocus
      />
      {q.trim().length >= 2 && dq.length >= 2 && (
        <div className={s.results}>
          {clients.isFetching && !items.length && <p className={s.hint}>Ищем…</p>}
          {items.map((c) => (
            <Fragment key={c.id}>
              <button type="button" className={s.item} onClick={() => onSelect(c)}>
                <span className={s.icon}>{c.kind === 'legal' ? <Building2 aria-hidden /> : <UserRound aria-hidden />}</span>
                <span className={s.selMain}>
                  <b>{c.name}</b>
                  <span>
                    {c.phone && (
                      <>
                        <Phone size={12} aria-hidden /> {formatPhone(c.phone)}
                      </>
                    )}
                    {c.inn && ` ИНН ${c.inn}`}
                    {c.ordersCount ? `, заявок: ${c.ordersCount}` : ''}
                  </span>
                </span>
              </button>
              {c.branches?.map((b) => (
                <button key={`b${b.id}`} type="button" className={s.item} style={{ paddingLeft: 'var(--s-8)' }} onClick={() => onSelect(c, b.id)}>
                  <span className={s.icon}>
                    <GitBranch aria-hidden />
                  </span>
                  <span className={s.selMain}>
                    <b>{c.name}, {b.name}</b>
                    <span>Филиал</span>
                  </span>
                </button>
              ))}
            </Fragment>
          ))}
          {kind === 'person' &&
            (people.data ?? [])
              .filter((c) => !items.some((i) => i.id === c.personClientId))
              .map((c) => (
                <button key={`c${c.id}`} type="button" className={s.item} onClick={() => pickPerson(c)}>
                  <span className={s.icon}>
                    <UserRound aria-hidden />
                  </span>
                  <span className={s.selMain}>
                    <b>{c.fullName}</b>
                    <span>
                      Сотрудник: {c.clientName}
                      {c.phone ? `, ${formatPhone(c.phone)}` : ''}
                    </span>
                  </span>
                </button>
              ))}
          {!clients.isFetching && !items.length && !(people.data ?? []).length && <p className={s.hint}>Такого клиента нет в базе.</p>}
        </div>
      )}
      <Button variant="secondary" block icon={<UserPlus size={18} aria-hidden />} onClick={() => onCreateNew(prefill)}>
        {q.trim() ? `Новый клиент: ${q.trim()}` : kind === 'legal' ? 'Новая организация' : 'Новый клиент'}
      </Button>
    </div>
  );
}
