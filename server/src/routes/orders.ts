import { Router } from 'express';
import {
  advanceOrderSchema,
  agreedSchema,
  can,
  intakeSchema,
  orderEditSchema,
  reassignOrderSchema,
  reopenOrderSchema,
  stepBackOrderSchema,
  type Contact,
  type DeviceWork,
  type OrderChange,
  type OrderDetail,
} from '@sd/shared';
import { many, one, pool, tx } from '../db/pool';
import { h, HttpError, intParam, parse } from '../lib/http';
import { requirePermission } from '../auth/session';
import { Outbox } from '../notify/notify';
import {
  activeStages,
  advanceOrder,
  canAdvanceOrder,
  createIntake,
  nextStageFor,
  reassignOrder,
  reopenOrder,
  stepBackOrder,
  prevStageFor,
} from '../services/orders';
import { CARTRIDGE_DEVICE_TYPE, DEVICE_SELECT, DEVICE_TITLE, likeEscape, NOT_MILEAGE_ROW, ORDER_SELECT, orderAccess, TASK_SELECT, WORK_SELECT } from '../services/sql';
import { assertOrderVisible } from '../services/access';
import { requestTaskClose } from '../services/tasks';
import { editOrder, logOrderChanges, show } from '../services/orderEdit';

export const ordersRouter = Router();

/**
 * Заявки, которые «застряли»: задачу текущего этапа закрыли, а заявка осталась на этом этапе (так было до того, как закрытие задачи
 * стало двигать этап). Показываем, что с каждой будет, и двигаем только те, что можно без решения человека (диагностика, ремонт).
 */
const STUCK_SQL = `
  SELECT o.id, o.number, c.name AS "clientName", ${DEVICE_TITLE} AS "deviceTitle", s.name AS "stageName", s.code AS "stageCode",
         u.full_name AS "responsibleName", o.responsible_id AS "responsibleId",
         lt.closed_at AS "closedAt", lt.close_comment AS "closeComment", lt.closed_by AS "closedBy",
         (SELECT n.name FROM stages n WHERE n.is_active AND n.sort > s.sort ORDER BY n.sort LIMIT 1) AS "nextStageName",
         EXISTS (SELECT 1 FROM device_works w WHERE w.order_id = o.id AND ${NOT_MILEAGE_ROW}) AS "hasWorks"
    FROM orders o
    JOIN clients c ON c.id = o.client_id
    JOIN devices d ON d.id = o.device_id
    JOIN device_types dt ON dt.id = d.device_type_id
    LEFT JOIN brands b ON b.id = d.brand_id
    LEFT JOIN models m ON m.id = d.model_id
    JOIN stages s ON s.id = o.stage_id
    LEFT JOIN users u ON u.id = o.responsible_id
    JOIN LATERAL (
      SELECT t.closed_at, t.close_comment, t.closed_by FROM tasks t
       WHERE t.order_id = o.id AND t.stage_id = o.stage_id AND t.status = 'done' AND t.closed_at >= o.stage_started_at
       ORDER BY t.closed_at DESC LIMIT 1
    ) lt ON true
   WHERE NOT s.is_final
     AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.order_id = o.id AND t.stage_id = o.stage_id AND t.status = 'open')`;

interface StuckRow {
  id: number;
  number: string;
  clientName: string;
  deviceTitle: string;
  stageName: string;
  stageCode: string;
  responsibleName: string | null;
  responsibleId: number | null;
  closedAt: Date;
  closeComment: string | null;
  closedBy: number | null;
  nextStageName: string | null;
  hasWorks: boolean;
}

/** Почему заявку нельзя подвинуть сама: нужен человек. */
function stuckProblem(r: StuckRow): string | null {
  if (r.stageCode === 'approval') return 'Нужно решение клиента: откройте заявку и нажмите «Согласовано» или «Отказ»';
  if (r.stageCode === 'ready') return 'Выдачу подтверждает человек: откройте заявку и отметьте, что техника возвращена';
  if (r.stageCode === 'repair' && !r.hasWorks) return 'Не записана работа по заявке: откройте заявку и запишите её';
  if (!r.nextStageName) return 'Дальше этапов нет';
  return null;
}

ordersRouter.get(
  '/orders/stuck',
  requirePermission('orders.advanceAny'),
  h(async (_req, res) => {
    const rows = await many<StuckRow>(`${STUCK_SQL} ORDER BY lt.closed_at`);
    res.json(rows.map((r) => ({ ...r, problem: stuckProblem(r) })));
  }),
);

/** Двигает выбранные застрявшие заявки на следующий этап: ответственный тот, кто закрыл задачу, комментарий — её комментарий. */
ordersRouter.post(
  '/orders/stuck/advance',
  requirePermission('orders.advanceAny'),
  h(async (req, res) => {
    const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 200) : [];
    const advanced: number[] = [];
    const blocked: { id: number; message: string }[] = [];
    for (const id of ids) {
      const outbox = new Outbox();
      try {
        await tx(async (db) => {
          const r = await one<StuckRow>(`${STUCK_SQL} AND o.id = $1`, [id], db);
          if (!r) throw new HttpError(409, 'Заявка уже не застряла');
          const problem = stuckProblem(r);
          if (problem) throw new HttpError(409, problem);
          const stages = await activeStages(db);
          const cur = stages.find((s) => s.code === r.stageCode)!;
          const next = nextStageFor(stages, cur.id, null);
          if (!next || next.isFinal) throw new HttpError(409, 'Дальше этапов нет');
          await advanceOrder(
            db,
            req.user!,
            id,
            { toStageId: next.id, responsibleId: r.closedBy ?? r.responsibleId ?? req.user!.id, dueAt: null, comment: r.closeComment, estimatedCost: null, declined: false },
            outbox,
          );
        });
        await outbox.flush();
        advanced.push(id);
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        blocked.push({ id, message: e.message });
      }
    }
    res.json({ advanced, blocked });
  }),
);

ordersRouter.get(
  '/orders',
  h(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const params: unknown[] = [];
    const where: string[] = [];
    const add = (sql: (p: string) => string, v: unknown) => {
      params.push(v);
      where.push(sql(`$${params.length}`));
    };
    if (!can(req.user!.role, 'orders.viewAll')) add((p) => orderAccess('o', p), req.user!.id);
    if (req.query.stage) add((p) => `o.stage_id = ${p}`, Number(req.query.stage));
    if (req.query.responsible) add((p) => `o.responsible_id = ${p}`, Number(req.query.responsible));
    if (req.query.mine === '1') add((p) => `o.responsible_id = ${p}`, req.user!.id);
    if (req.query.kind === 'person' || req.query.kind === 'legal') add((p) => `c.kind = ${p}`, req.query.kind);
    if (req.query.client) add((p) => `o.client_id = ${p}`, Number(req.query.client));
    if (req.query.branch) add((p) => `o.branch_id = ${p}`, Number(req.query.branch));
    // type: cartridge — только заявки на картриджи, equipment — всё остальное
    if (req.query.type === 'cartridge') add((p) => `dt.name = ${p}`, CARTRIDGE_DEVICE_TYPE);
    else if (req.query.type === 'equipment') add((p) => `dt.name <> ${p}`, CARTRIDGE_DEVICE_TYPE);
    if (req.query.overdue === '1') where.push(`o.stage_due_at < now() AND NOT s.is_final`);
    // По умолчанию выданные показываем только за последние 14 дней, чтобы список не разрастался.
    if (req.query.issued === 'all') {
      /* все */
    } else if (req.query.issued === 'only') where.push('s.is_final');
    else where.push(`(NOT s.is_final OR o.issued_at > now() - interval '14 days')`);
    if (q) {
      params.push(`%${likeEscape(q)}%`);
      const p = `$${params.length}`;
      where.push(
        `(o.number ILIKE ${p} OR c.name ILIKE ${p} OR c.phone_digits LIKE ${p} OR d.serial ILIKE ${p}
          OR coalesce(b.name, d.brand_text) ILIKE ${p} OR coalesce(m.name, d.model_text) ILIKE ${p} OR o.fault_text ILIKE ${p}
          OR d.inventory_no ILIKE ${p} OR d.location ILIKE ${p} OR o.requester_name ILIKE ${p} OR o.branch ILIKE ${p} OR br.name ILIKE ${p}
          OR c.contact_person ILIKE ${p} OR c.inn ILIKE ${p}
          OR EXISTS (SELECT 1 FROM client_contacts cc WHERE cc.client_id = c.id AND (cc.full_name ILIKE ${p} OR cc.phone_digits LIKE ${p})))`,
      );
    }
    const limit = Math.min(Number(req.query.limit) || 300, 500);
    params.push(limit);
    const sort =
      req.query.sort === 'due'
        ? 'o.stage_due_at NULLS LAST, o.id'
        : req.query.sort === 'old'
          ? 'o.created_at, o.id'
          : 'o.created_at DESC, o.id DESC';
    const rows = await many(
      `${ORDER_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY ${sort} LIMIT $${params.length}`,
      params,
    );
    res.json(rows);
  }),
);

ordersRouter.get(
  '/orders/:id',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const order = await one(`${ORDER_SELECT} WHERE o.id = $1`, [id]);
    if (!order) throw new HttpError(404, 'Заявка не найдена');
    await assertOrderVisible(req.user!, id);
    const raw = (await one(`SELECT * FROM orders WHERE id = $1`, [id]))!;
    const stages = await activeStages(pool);
    const [device, history, attachments, acts, tasks, accepted, contact, works, changes] = await Promise.all([
      one(`${DEVICE_SELECT} WHERE d.id = $1`, [raw.device_id]),
      many(
        `SELECT h.id, h.kind, h.stage_id AS "stageId", s.name AS "stageName", s.code AS "stageCode",
                h.responsible_id AS "responsibleId", u.full_name AS "responsibleName", f.full_name AS "fromUserName",
                h.started_at AS "startedAt", h.due_at AS "dueAt", h.finished_at AS "finishedAt", h.comment
           FROM order_history h JOIN stages s ON s.id = h.stage_id
           LEFT JOIN users u ON u.id = h.responsible_id LEFT JOIN users f ON f.id = h.from_user_id
          WHERE h.order_id = $1 ORDER BY h.started_at, h.id`,
        [id],
      ),
      many(
        `SELECT a.id, a.file_name AS "fileName", a.mime, a.size, a.created_at AS "createdAt", u.full_name AS "uploadedBy",
                '/api/files/' || a.id AS url
           FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.order_id = $1 ORDER BY a.created_at`,
        [id],
      ),
      many(
        `SELECT a.id, a.number, a.created_at AS "createdAt", a.updated_at AS "updatedAt", a.order_id AS "orderId",
                o.number AS "orderNumber", '' AS "clientName", '' AS "deviceTitle",
                coalesce((SELECT sum(round(i.qty * i.price, 2)) FROM act_items i WHERE i.act_id = a.id), 0) AS total
           FROM acts a JOIN orders o ON o.id = a.order_id WHERE a.order_id = $1 ORDER BY a.created_at`,
        [id],
      ),
      many(`${TASK_SELECT} WHERE t.order_id = $1 ORDER BY t.created_at`, [id]),
      one(`SELECT full_name FROM users WHERE id = $1`, [raw.accepted_by]),
      raw.contact_id
        ? one<Contact>(
            `SELECT c.id, c.client_id AS "clientId", c.full_name AS "fullName", c.phone, c.position, c.person_client_id AS "personClientId"
               FROM client_contacts c WHERE c.id = $1`,
            [raw.contact_id],
          )
        : Promise.resolve(null),
      many<DeviceWork>(`${WORK_SELECT} WHERE w.order_id = $1 ORDER BY w.done_at, w.id`, [id]),
      many<OrderChange>(
        `SELECT c.id, c.label, c.old_value AS "oldValue", c.new_value AS "newValue", u.full_name AS "userName", c.created_at AS "createdAt"
           FROM order_changes c LEFT JOIN users u ON u.id = c.user_id WHERE c.order_id = $1 ORDER BY c.id DESC`,
        [id],
      ),
    ]);
    const next = nextStageFor(stages, raw.stage_id, device.deviceType);
    // Передал заявку не тому: пока она у адресата, передавший может передать её заново
    const handedOverByMe =
      !raw.issued_at &&
      raw.responsible_id !== req.user!.id &&
      Boolean(
        await one(
          `SELECT 1 FROM order_history WHERE order_id = $1 AND finished_at IS NULL AND from_user_id = $2 AND responsible_id <> $2`,
          [id, req.user!.id],
        ),
      );
    const detail: OrderDetail = {
      ...order,
      device,
      faultIds: raw.fault_ids,
      faultText: raw.fault_text,
      appearance: raw.appearance,
      appearanceNote: raw.appearance_note,
      kit: raw.kit,
      kitNote: raw.kit_note,
      devicePassword: raw.device_password,
      department: raw.department,
      branch: raw.branch,
      requesterName: raw.requester_name,
      contact: contact ?? null,
      agreedTerm: raw.agreed_term,
      agreedSum: raw.agreed_sum == null ? null : Number(raw.agreed_sum),
      agreedPurchase: raw.agreed_purchase == null ? null : Number(raw.agreed_purchase),
      agreedNote: raw.agreed_note,
      works,
      deviceReturnedAt: raw.device_returned_at,
      outcome: raw.outcome,
      reopenCount: raw.reopen_count,
      canReopen:
        Boolean(raw.issued_at) &&
        (can(req.user!.role, 'orders.advanceAny') || raw.responsible_id === req.user!.id || raw.accepted_by === req.user!.id),
      changes,
      comment: raw.comment,
      estimatedCost: raw.estimated_cost,
      acceptedByName: accepted?.full_name ?? null,
      history,
      attachments,
      acts,
      tasks,
      batchId: raw.batch_id,
      receiptUrl: raw.batch_id ? `/api/documents/receipt/${raw.batch_id}.pdf` : '',
      nextStage: next,
      canAdvance: Boolean(next) && canAdvanceOrder(req.user!, raw),
      prevStage: prevStageFor(stages, raw.stage_id, device.deviceType),
      handedOverByMe,
    };
    res.json(detail);
  }),
);

ordersRouter.post(
  '/intake',
  requirePermission('intake.create'),
  h(async (req, res) => {
    const input = parse(intakeSchema, req.body);
    const outbox = new Outbox();
    const result = await tx((db) => createIntake(db, req.user!, input, outbox));
    await outbox.flush();
    res.status(201).json(result);
  }),
);

ordersRouter.post(
  '/orders/:id/advance',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(advanceOrderSchema, req.body);
    const outbox = new Outbox();
    const stage = await tx((db) => advanceOrder(db, req.user!, id, input, outbox));
    await outbox.flush();
    res.json({ ok: true, stage });
  }),
);

/** Просроченный этап: обычный сотрудник просит директора подтвердить закрытие (уходит запросом по задаче текущего этапа). */
ordersRouter.post(
  '/orders/:id/close-request',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 2000) : '';
    const outbox = new Outbox();
    await tx(async (db) => {
      const t = await one<{ id: number }>(
        `SELECT t.id FROM tasks t JOIN orders o ON o.id = t.order_id
          WHERE o.id = $1 AND t.stage_id = o.stage_id AND t.status = 'open' ORDER BY t.id DESC LIMIT 1`,
        [id],
        db,
      );
      if (!t) throw new HttpError(404, 'У этапа заявки нет открытой задачи');
      await requestTaskClose(db, req.user!, t.id, comment, outbox);
    });
    await outbox.flush();
    res.json({ ok: true });
  }),
);

ordersRouter.post(
  '/orders/:id/reassign',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(reassignOrderSchema, req.body);
    const outbox = new Outbox();
    await tx((db) => reassignOrder(db, req.user!, id, input, outbox));
    await outbox.flush();
    res.json({ ok: true });
  }),
);

ordersRouter.post(
  '/orders/:id/stepback',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(stepBackOrderSchema, req.body);
    const outbox = new Outbox();
    const stage = await tx((db) => stepBackOrder(db, req.user!, id, input, outbox));
    await outbox.flush();
    res.json({ ok: true, stage });
  }),
);

ordersRouter.post(
  '/orders/:id/reopen',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(reopenOrderSchema, req.body);
    const outbox = new Outbox();
    await tx((db) => reopenOrder(db, req.user!, id, input, outbox));
    await outbox.flush();
    res.json({ ok: true });
  }),
);

/** Что согласовали с клиентом: срок текстом и сумма. Правит ответственный или руководитель. */
ordersRouter.put(
  '/orders/:id/agreed',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(agreedSchema, req.body);
    await tx(async (db) => {
      await assertOrderVisible(req.user!, id, db);
      const old = await one<Record<string, any>>('SELECT agreed_term, agreed_sum, agreed_note, agreed_purchase FROM orders WHERE id = $1 FOR UPDATE', [id], db);
      if (!old) throw new HttpError(404, 'Заявка не найдена');
      await db.query(
        `UPDATE orders SET agreed_term = $2, agreed_sum = $3, agreed_note = $4,
                agreed_purchase = CASE WHEN $5::boolean THEN $6::numeric ELSE agreed_purchase END, updated_at = now() WHERE id = $1`,
        [id, input.agreedTerm, input.agreedSum ?? null, input.agreedNote ?? null, input.agreedPurchase !== undefined, input.agreedPurchase ?? null],
      );
      const num = (v: unknown) => (v == null ? null : show(Number(v)));
      await logOrderChanges(db, id, req.user!.id, [
        { field: 'agreedTerm', label: 'Согласовано: срок', oldValue: show(old.agreed_term), newValue: show(input.agreedTerm) },
        { field: 'agreedSum', label: 'Согласовано: сумма', oldValue: num(old.agreed_sum), newValue: num(input.agreedSum) },
        { field: 'agreedNote', label: 'Согласовано: разговор с клиентом', oldValue: show(old.agreed_note), newValue: show(input.agreedNote) },
        ...(input.agreedPurchase !== undefined
          ? [{ field: 'agreedPurchase', label: 'Согласовано: закупка', oldValue: num(old.agreed_purchase), newValue: num(input.agreedPurchase) }]
          : []),
      ]);
    });
    res.json({ ok: true });
  }),
);

/** Правка заявки после приёма (любой, кто её видит). Всё, что изменили, остаётся в журнале правок. */
ordersRouter.patch(
  '/orders/:id',
  h(async (req, res) => {
    const id = intParam(req.params.id);
    const input = parse(orderEditSchema, req.body);
    const changed = await tx((db) => editOrder(db, req.user!, id, input));
    res.json({ ok: true, changed });
  }),
);
