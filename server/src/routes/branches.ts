import { Router } from 'express';
import { branchSchema, normalizePhone } from '@sd/shared';
import { many, one, pool, tx } from '../db/pool';
import { h, HttpError, intParam, parse } from '../lib/http';
import { requirePermission } from '../auth/session';
import { broadcast } from '../notify/hub';
import { makeBranch, previewMakeBranch } from '../services/branches';

export const branchesRouter = Router();

const BRANCH_SELECT = `
  SELECT b.id, b.client_id AS "clientId", b.name, b.address, b.contact_person AS "contactPerson", b.phone,
         (SELECT count(*)::int FROM orders o WHERE o.branch_id = b.id) AS "ordersCount"
    FROM client_branches b`;

/** Список нужен и форме приёма, поэтому читать могут все, у кого есть заявки и клиенты. */
branchesRouter.get(
  '/clients/:id/branches',
  requirePermission('workspace.view'),
  h(async (req, res) => {
    res.json(await many(`${BRANCH_SELECT} WHERE b.client_id = $1 ORDER BY b.name`, [intParam(req.params.id)]));
  }),
);

branchesRouter.post(
  '/clients/:id/branches',
  requirePermission('clients.fleet'),
  h(async (req, res) => {
    const clientId = intParam(req.params.id);
    const input = parse(branchSchema, req.body);
    const c = await one<{ kind: string }>('SELECT kind FROM clients WHERE id = $1', [clientId]);
    if (!c) throw new HttpError(404, 'Клиент не найден');
    if (c.kind !== 'legal') throw new HttpError(400, 'Филиалы бывают только у организаций');
    if (await one('SELECT 1 FROM client_branches WHERE client_id = $1 AND lower(name) = lower($2)', [clientId, input.name])) {
      throw new HttpError(409, 'Филиал с таким названием уже есть');
    }
    const row = await one<{ id: number }>(
      `INSERT INTO client_branches (client_id, name, address, contact_person, phone, phone_digits)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [clientId, input.name, input.address, input.contactPerson, input.phone, input.phone ? normalizePhone(input.phone) : null],
    );
    broadcast('changed', { scopes: ['clients'] });
    res.status(201).json({ id: row!.id });
  }),
);

branchesRouter.put(
  '/branches/:id',
  requirePermission('clients.fleet'),
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(branchSchema, req.body);
    const cur = await one<{ client_id: number }>('SELECT client_id FROM client_branches WHERE id = $1', [id]);
    if (!cur) throw new HttpError(404, 'Филиал не найден');
    if (await one('SELECT 1 FROM client_branches WHERE client_id = $1 AND lower(name) = lower($2) AND id <> $3', [cur.client_id, input.name, id])) {
      throw new HttpError(409, 'Филиал с таким названием уже есть');
    }
    await pool.query(
      'UPDATE client_branches SET name = $2, address = $3, contact_person = $4, phone = $5, phone_digits = $6 WHERE id = $1',
      [id, input.name, input.address, input.contactPerson, input.phone, input.phone ? normalizePhone(input.phone) : null],
    );
    broadcast('changed', { scopes: ['clients', 'orders'] });
    res.json({ ok: true });
  }),
);

/** Заявки удалённого филиала остаются у контрагента без филиала. */
branchesRouter.delete(
  '/branches/:id',
  requirePermission('clients.fleet'),
  h(async (req, res) => {
    const r = await pool.query('DELETE FROM client_branches WHERE id = $1', [intParam(req.params.id)]);
    if (!r.rowCount) throw new HttpError(404, 'Филиал не найден');
    broadcast('changed', { scopes: ['clients', 'orders'] });
    res.json({ ok: true });
  }),
);

/** Дубль → филиал основного контрагента. Без `apply` только показывает, что произойдёт. */
branchesRouter.post(
  '/clients/:id/make-branch',
  requirePermission('clients.edit'),
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const target = intParam(req.body?.targetId, 'targetId');
    const name = typeof req.body?.name === 'string' ? req.body.name : undefined;
    if (req.body?.apply !== true) return res.json(await previewMakeBranch(pool, id, target, name));
    const result = await tx((db) => makeBranch(db, id, target, name));
    broadcast('changed', { scopes: ['clients', 'orders', 'tasks', 'dashboard'] });
    res.json(result);
  }),
);
