import { normalizePhone } from '@sd/shared';
import { many, one, type Db } from '../db/pool';
import { HttpError } from '../lib/http';
import { mergeClients, previewMerge } from './clientMerge';

/** Название филиала по умолчанию: имя дубля без имени основного контрагента («Логист Авто Тюмень» → «Тюмень»). */
export function defaultBranchName(fromName: string, toName: string) {
  const f = fromName.trim();
  const t = toName.trim();
  const rest = f.toLowerCase().startsWith(t.toLowerCase()) ? f.slice(t.length).replace(/^[\s,.\-–—]+/, '').trim() : '';
  return rest.length >= 2 ? rest : f;
}

async function check(db: Db, fromId: number, toId: number, name?: string) {
  const plan = await previewMerge(db, fromId, toId);
  const kinds = await many<{ id: number; kind: string }>('SELECT id, kind FROM clients WHERE id = ANY ($1)', [[fromId, toId]], db);
  if (kinds.some((k) => k.kind !== 'legal')) throw new HttpError(400, 'Филиалы бывают только у организаций');
  if (await one('SELECT 1 FROM client_branches WHERE client_id = $1', [fromId], db)) {
    throw new HttpError(400, 'У этой организации уже есть свои филиалы: сначала перенесите их или удалите');
  }
  const branchName = (name ?? '').trim() || defaultBranchName(plan.from.name, plan.to.name);
  if (await one('SELECT 1 FROM client_branches WHERE client_id = $1 AND lower(name) = lower($2)', [toId, branchName], db)) {
    throw new HttpError(409, `У «${plan.to.name}» уже есть филиал «${branchName}»`);
  }
  return { plan, branchName };
}

/** Что произойдёт, без изменений. */
export async function previewMakeBranch(db: Db, fromId: number, toId: number, name?: string) {
  const { plan, branchName } = await check(db, fromId, toId, name);
  return { ...plan, branchName };
}

/**
 * Делает из дубля филиал основного контрагента: создаёт филиал из данных дубля, переносит всё тем же способом, что и «Перенести всё»,
 * и привязывает заявки дубля к новому филиалу. Всё в одной транзакции.
 */
export async function makeBranch(db: Db, fromId: number, toId: number, name?: string) {
  const { plan, branchName } = await check(db, fromId, toId, name);
  const src = (await one<{ address: string | null; contact_person: string | null; phone: string | null }>(
    'SELECT address, contact_person, phone FROM clients WHERE id = $1',
    [fromId],
    db,
  ))!;
  const orderIds = (await many<{ id: number }>('SELECT id FROM orders WHERE client_id = $1', [fromId], db)).map((r) => r.id);
  const branch = (await one<{ id: number }>(
    `INSERT INTO client_branches (client_id, name, address, contact_person, phone, phone_digits)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [toId, branchName, src.address, src.contact_person, src.phone, src.phone ? normalizePhone(src.phone) : null],
    db,
  ))!;
  await mergeClients(db, fromId, toId);
  await db.query('UPDATE orders SET branch_id = $2 WHERE id = ANY ($1)', [orderIds, branch.id]);
  return { ...plan, branchName, branchId: branch.id };
}
