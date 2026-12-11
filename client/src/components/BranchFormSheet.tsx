import { useEffect, useState } from 'react';
import type { Branch } from '@sd/shared';
import { api, ApiError } from '@/api/http';
import { useInvalidate } from '@/api/queries';
import { Button } from '@/ui/Button';
import { ErrorBox } from '@/ui/Display';
import { Field, Input, formStyles } from '@/ui/Form';
import { Sheet } from '@/ui/Sheet';

/** Новый филиал или правка существующего: название или город, адрес, контактное лицо, телефон. */
export function BranchFormSheet({
  open,
  clientId,
  branch,
  onClose,
}: {
  open: boolean;
  clientId: number;
  branch: Branch | null;
  onClose: () => void;
}) {
  const inv = useInvalidate();
  const [v, setV] = useState({ name: '', address: '', contactPerson: '', phone: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setV({ name: branch?.name ?? '', address: branch?.address ?? '', contactPerson: branch?.contactPerson ?? '', phone: branch?.phone ?? '' });
    setError('');
  }, [open, branch]);

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV((p) => ({ ...p, [k]: e.target.value }));

  const save = async () => {
    setError('');
    if (v.name.trim().length < 2) return setError('Укажите название или город');
    setBusy(true);
    try {
      const body = {
        name: v.name.trim(),
        address: v.address.trim() || null,
        contactPerson: v.contactPerson.trim() || null,
        phone: v.phone.trim() || null,
      };
      if (branch) await api.put(`/branches/${branch.id}`, body);
      else await api.post(`/clients/${clientId}/branches`, body);
      inv('branches', 'clients', 'orders', 'order');
      onClose();
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={branch ? 'Правка филиала' : 'Новый филиал'}
      width={480}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Отмена
          </Button>
          <Button onClick={save} loading={busy}>
            Сохранить
          </Button>
        </>
      }
    >
      <div className="stack">
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className={formStyles.grid2}>
          <Field label="Название или город" className={formStyles.span2}>
            <Input value={v.name} onChange={set('name')} autoComplete="off" data-autofocus maxLength={120} placeholder="Например: Тюмень" />
          </Field>
          <Field label="Адрес" optional className={formStyles.span2}>
            <Input value={v.address} onChange={set('address')} autoComplete="off" maxLength={300} />
          </Field>
          <Field label="Контактное лицо" optional>
            <Input value={v.contactPerson} onChange={set('contactPerson')} autoComplete="off" maxLength={120} />
          </Field>
          <Field label="Телефон" optional>
            <Input value={v.phone} onChange={set('phone')} type="tel" inputMode="tel" autoComplete="off" placeholder="+7 900 000-00-00" maxLength={32} />
          </Field>
        </div>
      </div>
    </Sheet>
  );
}
