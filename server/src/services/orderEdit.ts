import type { OrderEditInput } from '@sd/shared';
import { many, one, type Db } from '../db/pool';
import { HttpError } from '../lib/http';
import { assertOrderVisible } from './access';
import type { Actor } from './tasks';

export interface OrderChangeRow {
  field: string;
  label: string;
  oldValue: string | null;
  newValue: string | null;
}

/** Значение для журнала: пусто, пустой список и пустая строка считаются одним и тем же «не заполнено». */
export const show = (v: unknown): string | null => {
  if (v == null) return null;
  if (Array.isArray(v)) return v.length ? v.join(', ') : null;
  const s = String(v).trim();
  return s ? s : null;
};

/** Пишет в журнал только то, что реально поменялось. Записи нельзя править и удалять: этого не даёт триггер в базе. */
export async function logOrderChanges(db: Db, orderId: number, userId: number, changes: OrderChangeRow[]) {
  for (const c of changes) {
    if (c.oldValue === c.newValue) continue;
    await db.query(
      'INSERT INTO order_changes (order_id, user_id, field, label, old_value, new_value) VALUES ($1, $2, $3, $4, $5, $6)',
      [orderId, userId, c.field, c.label, c.oldValue, c.newValue],
    );
  }
}

const TEXT_FIELDS = [
  ['faultText', 'fault_text', 'Описание неисправности'],
  ['appearanceNote', 'appearance_note', 'Внешний вид: заметка'],
  ['kitNote', 'kit_note', 'Комплектность: заметка'],
  ['devicePassword', 'device_password', 'Пароль устройства'],
  ['department', 'department', 'Отдел'],
  ['comment', 'comment', 'Комментарий'],
] as const;
const LIST_FIELDS = [
  ['appearance', 'appearance', 'Внешний вид'],
  ['kit', 'kit', 'Комплектность'],
] as const;

/** Правка заявки после приёма. Любой сотрудник, который видит заявку, может её править; каждое изменение остаётся в журнале. */
export async function editOrder(db: Db, actor: Actor, id: number, input: OrderEditInput): Promise<number> {
  await assertOrderVisible(actor, id, db);
  const raw = await one<Record<string, any>>('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id], db);
  if (!raw) throw new HttpError(404, 'Заявка не найдена');

  const sets: string[] = [];
  const values: unknown[] = [id];
  const changes: OrderChangeRow[] = [];
  const set = (column: string, value: unknown, field: string, label: string, oldValue: string | null, newValue: string | null) => {
    if (oldValue === newValue) return;
    values.push(value);
    sets.push(`${column} = $${values.length}`);
    changes.push({ field, label, oldValue, newValue });
  };

  for (const [key, column, label] of TEXT_FIELDS) {
    const v = input[key];
    if (v === undefined) continue;
    // Пароль в журнал не пишем: записи там нельзя стереть. Остаётся только факт, что пароль меняли.
    if (key === 'devicePassword') {
      const changed = show(raw[column]) !== show(v);
      if (changed) set(column, v, key, label, raw[column] ? 'задан' : null, v ? 'изменён' : 'убран');
    } else set(column, v, key, label, show(raw[column]), show(v));
  }
  for (const [key, column, label] of LIST_FIELDS) {
    const v = input[key];
    if (v !== undefined) set(column, v, key, label, show(raw[column]), show(v));
  }
  if (input.estimatedCost !== undefined) {
    const old = raw.estimated_cost == null ? null : Number(raw.estimated_cost);
    set('estimated_cost', input.estimatedCost, 'estimatedCost', 'Примерная стоимость', show(old), show(input.estimatedCost));
  }
  if (input.faultIds !== undefined) {
    const names = async (ids: number[]) =>
      ids.length ? (await many<{ name: string }>('SELECT name FROM faults WHERE id = ANY($1) ORDER BY name', [ids], db)).map((r) => r.name) : [];
    set('fault_ids', input.faultIds, 'faultIds', 'Типовые неисправности', show(await names(raw.fault_ids)), show(await names(input.faultIds)));
  }
  if (input.contactId !== undefined) {
    const name = async (cid: number | null) =>
      cid ? ((await one<{ full_name: string }>('SELECT full_name FROM client_contacts WHERE id = $1', [cid], db))?.full_name ?? null) : null;
    if (input.contactId && !(await one('SELECT 1 FROM client_contacts WHERE id = $1 AND client_id = $2', [input.contactId, raw.client_id], db))) {
      throw new HttpError(400, 'Этот сотрудник не из организации заявки');
    }
    set('contact_id', input.contactId, 'contactId', 'Заявку подал', await name(raw.contact_id), await name(input.contactId));
  }
  if (input.branchId !== undefined) {
    const name = async (bid: number | null) =>
      bid ? ((await one<{ name: string }>('SELECT name FROM client_branches WHERE id = $1', [bid], db))?.name ?? null) : null;
    if (input.branchId && !(await one('SELECT 1 FROM client_branches WHERE id = $1 AND client_id = $2', [input.branchId, raw.client_id], db))) {
      throw new HttpError(400, 'Этого филиала нет у организации заявки');
    }
    set('branch_id', input.branchId, 'branchId', 'Филиал', await name(raw.branch_id), await name(input.branchId));
  }

  if (!sets.length) return 0;
  await db.query(`UPDATE orders SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, values);
  await logOrderChanges(db, id, actor.id, changes);
  return changes.length;
}
