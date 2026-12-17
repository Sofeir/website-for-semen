import { useEffect, useMemo, useState } from 'react';
import type { Contact, OrderDetail } from '@sd/shared';
import { api, ApiError } from '@/api/http';
import { useBranches, useDictionaries, useInvalidate } from '@/api/queries';
import { ContactPicker } from '@/components/ContactPicker';
import { Button } from '@/ui/Button';
import { ErrorBox } from '@/ui/Display';
import { ChipGroup, Field, Input, Select, Textarea } from '@/ui/Form';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';

/**
 * Правка заявки после приёма: неисправность, внешний вид, комплектность, пароль, отдел, кто подал, филиал, комментарий, стоимость.
 * Править может любой, кто видит заявку. Что поменяли, остаётся в «Истории изменений» и стереть это нельзя.
 */
export function OrderEditSheet({ order, open, onClose }: { order: OrderDetail; open: boolean; onClose: () => void }) {
  const dict = useDictionaries();
  const inv = useInvalidate();
  const toast = useToast();
  const branches = useBranches(order.clientId, true);
  const [faultIds, setFaultIds] = useState<number[]>([]);
  const [faultText, setFaultText] = useState('');
  const [appearance, setAppearance] = useState<string[]>([]);
  const [appearanceNote, setAppearanceNote] = useState('');
  const [kit, setKit] = useState<string[]>([]);
  const [kitNote, setKitNote] = useState('');
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState('');
  const [comment, setComment] = useState('');
  const [cost, setCost] = useState('');
  const [branchId, setBranchId] = useState('');
  const [contact, setContact] = useState<Contact | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFaultIds(order.faultIds);
    setFaultText(order.faultText ?? '');
    setAppearance(order.appearance);
    setAppearanceNote(order.appearanceNote ?? '');
    setKit(order.kit);
    setKitNote(order.kitNote ?? '');
    setPassword(order.devicePassword ?? '');
    setDepartment(order.department ?? '');
    setComment(order.comment ?? '');
    setCost(order.estimatedCost === null ? '' : String(order.estimatedCost));
    setBranchId(order.branchId ? String(order.branchId) : '');
    setContact(order.contact);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, order.id]);

  const faults = useMemo(
    () => (dict.data?.faults ?? []).filter((f) => f.isActive && (f.parentId == null || f.parentId === order.device.deviceTypeId)),
    [dict.data, order.device.deviceTypeId],
  );
  const appearanceOptions = (dict.data?.appearance ?? []).filter((a) => a.isActive).map((a) => a.name);
  const kitOptions = (dict.data?.kit ?? []).filter((a) => a.isActive).map((a) => a.name);

  const save = async () => {
    setError('');
    const money = cost.trim() ? Number(cost.replace(/\s/g, '').replace(',', '.')) : null;
    if (money !== null && (!Number.isFinite(money) || money < 0)) return setError('Стоимость — неотрицательное число');
    setBusy(true);
    try {
      const r = await api.patch<{ changed: number }>(`/orders/${order.id}`, {
        faultIds,
        faultText: faultText.trim() || null,
        appearance,
        appearanceNote: appearanceNote.trim() || null,
        kit,
        kitNote: kitNote.trim() || null,
        devicePassword: password.trim() || null,
        department: department.trim() || null,
        comment: comment.trim() || null,
        estimatedCost: money,
        branchId: branchId ? Number(branchId) : null,
        contactId: contact?.id ?? null,
      });
      inv('order', 'orders');
      if (r.changed) toast.success('Сохранено', `Изменено полей: ${r.changed}. Запись осталась в истории изменений`);
      else toast.show({ tone: 'info', title: 'Ничего не поменялось' });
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
      title="Править заявку"
      subtitle={`№${order.number}. Каждая правка остаётся в истории изменений, стереть её нельзя`}
      width={560}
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
        <Field label="Неисправность" group>
          <div className="stack" style={{ gap: 'var(--s-3)' }}>
            <ChipGroup
              label="Типовые неисправности"
              options={faults.map((f) => f.name)}
              value={faultIds.map((id) => faults.find((f) => f.id === id)?.name ?? '').filter(Boolean)}
              onChange={(names) => setFaultIds(names.map((n) => faults.find((f) => f.name === n)!.id))}
            />
            <Textarea
              value={faultText}
              onChange={(e) => setFaultText(e.target.value)}
              rows={2}
              maxLength={1000}
              aria-label="Описание неисправности"
              placeholder="Со слов клиента: что случилось и когда"
            />
          </div>
        </Field>
        <Field label="Внешний вид" group>
          <div className="stack" style={{ gap: 'var(--s-3)' }}>
            <ChipGroup label="Внешний вид" options={appearanceOptions} value={appearance} onChange={setAppearance} />
            <Input value={appearanceNote} onChange={(e) => setAppearanceNote(e.target.value)} maxLength={500} aria-label="Заметка о внешнем виде" placeholder="Заметка" />
          </div>
        </Field>
        <Field label="Комплектность" group>
          <div className="stack" style={{ gap: 'var(--s-3)' }}>
            <ChipGroup label="Комплектность" options={kitOptions} value={kit} onChange={setKit} />
            <Input value={kitNote} onChange={(e) => setKitNote(e.target.value)} maxLength={500} aria-label="Заметка о комплектности" placeholder="Заметка" />
          </div>
        </Field>
        <Field label="Заявку подал" optional>
          <ContactPicker clientId={order.clientId} value={contact} onChange={setContact} />
        </Field>
        {branches.data?.length ? (
          <Field label="Филиал" optional>
            <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Без филиала</option>
              {branches.data.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field label="Отдел" optional>
          <Input value={department} onChange={(e) => setDepartment(e.target.value)} maxLength={120} />
        </Field>
        <Field label="Пароль устройства" optional>
          <Input value={password} onChange={(e) => setPassword(e.target.value)} maxLength={200} autoComplete="off" />
        </Field>
        <Field label="Примерная стоимость, ₽" optional>
          <Input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
        </Field>
        <Field label="Комментарий" optional>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} maxLength={2000} />
        </Field>
      </div>
    </Sheet>
  );
}
