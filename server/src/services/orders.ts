import {
  can,
  formatOrderNumber,
  type AdvanceOrderInput,
  type ReopenOrderInput,
  type IntakeInput,
  type IntakeResult,
  type ReassignOrderInput,
  type Stage,
  type StepBackOrderInput,
} from '@sd/shared';
import { many, one, type Db } from '../db/pool';
import { forbidden, HttpError } from '../lib/http';
import type { Outbox } from '../notify/notify';
import { createClient, replaceFleet } from './clients';
import { getWorkSettings } from './settings';
import { orderContext } from './context';
import { assertSerialFree } from './serial';
import { assertCounterNotLess, assertCounterRecorded, PRINTER_TYPE } from './mileage';
import { DEVICE_TITLE, NOT_MILEAGE_ROW, TASK_AWAITING_ISSUE } from './sql';
import {
  assertActiveUser,
  assertDueNotLater,
  canConfirmOverdue,
  closeTasks,
  createTask,
  moveTask,
  normalizeDue,
  OVERDUE_CLOSE_MESSAGE,
  notifyParticipants,
  replaceOpenHandover,
  retractTransferNotices,
  type Actor,
} from './tasks';
import { defaultDue, formatDateTimeRu, monthAhead } from './workTime';

export async function activeStages(db: Db): Promise<Stage[]> {
  return many<Stage>(
    `SELECT id, code, name, sort, color, sla_hours AS "slaHours", is_final AS "isFinal", is_active AS "isActive"
       FROM stages WHERE is_active ORDER BY sort, id`,
    [],
    db,
  );
}

export const CARTRIDGE_TYPE = 'Картридж';

/** Картриджи с директором не согласуют: для них этап «Согласование» пропускается. */
export function nextStageFor(stages: Stage[], currentId: number, deviceType: string | null | undefined): Stage | null {
  const next = nextStageOf(stages, currentId);
  if (next && deviceType === CARTRIDGE_TYPE && next.code === 'approval') return nextStageOf(stages, next.id) ?? next;
  return next;
}

async function deviceTypeName(db: Db, deviceId: number): Promise<string | null> {
  const r = await one<{ name: string }>(
    'SELECT dt.name FROM devices d JOIN device_types dt ON dt.id = d.device_type_id WHERE d.id = $1',
    [deviceId],
    db,
  );
  return r?.name ?? null;
}

/**
 * Этап, на который можно вернуть заявку. На «Приём» не возвращаем (с него начинается заявка), выданную открывают заново.
 * Для картриджей «Согласование» пропускаем и в обратную сторону.
 */
export function prevStageFor(stages: Stage[], currentId: number, deviceType: string | null | undefined): Stage | null {
  const idx = stages.findIndex((s) => s.id === currentId);
  if (idx < 2 || stages[idx]?.isFinal) return null;
  let prev = stages[idx - 1];
  if (deviceType === CARTRIDGE_TYPE && prev.code === 'approval') prev = stages[idx - 2];
  return prev && stages.indexOf(prev) >= 1 ? prev : null;
}

/** Следующий допустимый этап. Перескакивать нельзя. */
export function nextStageOf(stages: Stage[], currentId: number): Stage | null {
  const idx = stages.findIndex((s) => s.id === currentId);
  if (idx < 0) return null;
  return stages[idx + 1] ?? null;
}

/** Предпоследний этап («Готово») — о нём сообщаем приёмщику. */
export function isReadyStage(stages: Stage[], stageId: number) {
  const idx = stages.findIndex((s) => s.id === stageId);
  return idx >= 0 && idx === stages.length - 2;
}

export function canAdvanceOrder(actor: Actor, order: { responsible_id: number | null }) {
  return can(actor.role, 'orders.advanceAny') || order.responsible_id === actor.id;
}

async function deviceTitle(db: Db, deviceId: number) {
  const r = await one<{ title: string }>(
    `SELECT ${DEVICE_TITLE} AS title FROM devices d
       JOIN device_types dt ON dt.id = d.device_type_id
       LEFT JOIN brands b ON b.id = d.brand_id
       LEFT JOIN models m ON m.id = d.model_id
      WHERE d.id = $1`,
    [deviceId],
    db,
  );
  return r?.title ?? 'Техника';
}

/** Типы техники, у которых серийный номер обязателен при приёме. Остальным (компьютер, периферия) номер присваивается сам. */
const SERIAL_REQUIRED = ['Ноутбук', 'Принтеры/МФУ'];

const stageTaskTitle = (stage: Stage, title: string, number: string) => `${stage.name}: ${title}, №${number}`;

/**
 * Приём техники. Одна транзакция: клиент (новый или найденный), техника, заявки,
 * этап «Приём» закрыт сразу, заявка уходит на следующий этап с задачей ответственному.
 */
export async function createIntake(db: Db, actor: Actor, input: IntakeInput, outbox: Outbox): Promise<IntakeResult> {
  let clientId = input.clientId ?? null;
  if (clientId) {
    const c = await one('SELECT id FROM clients WHERE id = $1', [clientId], db);
    if (!c) throw new HttpError(400, 'Клиент не найден');
  } else {
    clientId = await createClient(db, actor.id, { ...input.newClient!, kind: input.clientKind });
  }
  const client = (await one<{ name: string; kind: string }>('SELECT name, kind FROM clients WHERE id = $1', [clientId], db))!;

  // Сотрудник организации, от которого пришла заявка: должен принадлежать этой организации.
  let contact: { id: number; full_name: string } | null = null;
  if (input.contactId) {
    contact =
      (await one<{ id: number; full_name: string }>(
        'SELECT id, full_name FROM client_contacts WHERE id = $1 AND client_id = $2',
        [input.contactId, clientId],
        db,
      )) ?? null;
    if (!contact) throw new HttpError(400, 'Этот сотрудник не из выбранной организации');
  }

  // Филиал: только из филиалов выбранной организации
  let branchId: number | null = null;
  if (input.branchId) {
    const b = await one<{ id: number }>('SELECT id FROM client_branches WHERE id = $1 AND client_id = $2', [input.branchId, clientId], db);
    if (!b) throw new HttpError(400, 'Этот филиал не из выбранной организации');
    branchId = b.id;
  }

  // Пользователь техники: тоже человек этой организации
  let userContactId: number | null = null;
  if (input.userContactId) {
    const u = await one<{ id: number }>('SELECT id FROM client_contacts WHERE id = $1 AND client_id = $2', [input.userContactId, clientId], db);
    if (!u) throw new HttpError(400, 'Пользователь техники не из выбранной организации');
    userContactId = u.id;
  }

  // Парк техники организации правят только те, кто может править клиентов: у остальных чек-лист при приёме игнорируется, приём не блокируется.
  if (input.fleet && client.kind === 'legal' && (can(actor.role, 'clients.edit') || !input.clientId)) {
    await replaceFleet(db, clientId, input.fleet);
  }

  const stages = await activeStages(db);
  if (stages.length < 3) throw new HttpError(500, 'В справочнике меньше трёх активных этапов');
  const [entry, work] = stages;
  const responsible = await assertActiveUser(db, input.responsibleId);
  const due = await normalizeDue(db, input.dueAt);

  const batch = await one<{ id: number }>(
    'INSERT INTO intake_batches (client_id, comment, created_by) VALUES ($1, $2, $3) RETURNING id',
    [clientId, input.comment, actor.id],
    db,
  );

  const orderIds: number[] = [];
  const orderNumbers: string[] = [];
  for (const item of input.devices) {
    const dv = item.device;
    let deviceId: number;
    if (dv.id) {
      const existing = await one<{ id: number }>(
        'SELECT id FROM devices WHERE id = $1 AND client_id = $2',
        [dv.id, clientId],
        db,
      );
      if (!existing) throw new HttpError(400, 'Эта техника принадлежит другому клиенту');
      deviceId = existing.id;
      if (dv.serial) {
        await assertSerialFree(db, dv.serial, deviceId, `devices.${input.devices.indexOf(item)}.device.serial`);
        await db.query('UPDATE devices SET serial = $2 WHERE id = $1 AND serial IS NULL', [deviceId, dv.serial]);
      }
    } else {
      const type = await one<{ name: string }>('SELECT name FROM device_types WHERE id = $1', [dv.deviceTypeId], db);
      if (type && SERIAL_REQUIRED.includes(type.name) && !dv.serial) {
        throw new HttpError(400, `Для техники «${type.name}» серийный номер обязателен`, {
          fields: { [`devices.${input.devices.indexOf(item)}.device.serial`]: 'Серийный номер обязателен' },
        });
      }
      await assertSerialFree(db, dv.serial, undefined, `devices.${input.devices.indexOf(item)}.device.serial`);
      const row = await one<{ id: number }>(
        `INSERT INTO devices (client_id, device_type_id, brand_id, brand_text, model_id, model_text, serial)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          clientId,
          dv.deviceTypeId,
          dv.brandId ?? null,
          dv.brandId ? null : dv.brandText,
          dv.modelId ?? null,
          dv.modelId ? null : dv.modelText,
          dv.serial,
        ],
        db,
      );
      deviceId = row!.id;
      // Системный блок без серийного номера: присваиваем свой номер, чтобы технику можно было найти и вести журнал.
      if (type?.name === 'Компьютер' && !dv.serial) {
        await db.query('UPDATE devices SET inventory_no = $2 WHERE id = $1', [deviceId, `ПК-${String(deviceId).padStart(4, '0')}`]);
      }
    }

    if (userContactId) await db.query('UPDATE devices SET user_contact_id = $2 WHERE id = $1', [deviceId, userContactId]);
    // Если счётчик отстал от уже занятых номеров (перенос базы, ручная правка), берём следующий свободный, а не падаем на дубле.
    // Картриджи сразу в работу (заправка), без диагностики и согласования
    const cartridge = (await deviceTypeName(db, deviceId)) === CARTRIDGE_TYPE;
    const startStage = cartridge ? (stages.find((s) => s.code === 'repair') ?? work) : work;
    const faultText = item.cartridge ? `Заправка картриджей: ${item.qty} шт.` : item.faultText;
    let number = '';
    for (let attempt = 0; attempt < 50; attempt++) {
      const seq = await one<{ n: number }>(`SELECT nextval('order_number_seq') AS n`, [], db);
      number = formatOrderNumber(seq!.n);
      if (!(await one('SELECT 1 FROM orders WHERE number = $1', [number], db))) break;
    }
    const order = await one<{ id: number }>(
      `INSERT INTO orders (number, batch_id, client_id, device_id, stage_id, responsible_id, stage_due_at,
                           fault_ids, fault_text, appearance, appearance_note, kit, kit_note, device_password,
                           department, comment, accepted_by, branch, requester_name, contact_id, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21) RETURNING id`,
      [
        number,
        batch!.id,
        clientId,
        deviceId,
        startStage.id,
        responsible.id,
        due,
        item.faultIds,
        faultText,
        item.appearance,
        item.appearanceNote,
        item.kit,
        item.kitNote,
        item.devicePassword,
        // Отдел обязателен для организации: если не назвали, это «Общий зал»
        client.kind === 'legal' ? item.department?.trim() || 'Общий зал' : item.department,
        input.comment,
        actor.id,
        input.branch,
        contact ? contact.full_name : input.requesterName,
        contact?.id ?? null,
        branchId,
      ],
      db,
    );
    const orderId = order!.id;
    await db.query(
      `INSERT INTO order_history (order_id, stage_id, responsible_id, started_at, finished_at, comment)
       VALUES ($1, $2, $3, now(), now(), 'Техника принята')`,
      [orderId, entry.id, actor.id],
    );
    await db.query(
      `INSERT INTO order_history (order_id, stage_id, responsible_id, from_user_id, due_at) VALUES ($1, $2, $3, $4, $5)`,
      [orderId, startStage.id, responsible.id, actor.id, due],
    );
    const title = await deviceTitle(db, deviceId);
    if (item.cartridge && cartridge) {
      // Заправка записывается в работы: так она попадает в отчёты по клиенту, как при записи из карточки клиента
      await db.query(
        `INSERT INTO device_works (client_id, device_id, order_id, kind, title, qty, note, created_by, performer_id, amount, ops)
         VALUES ($1, $2, $3, 'refill', $4, $5, $6, $7, $8, $9, $10)`,
        [clientId, deviceId, orderId, (dv.modelText?.trim() || title).slice(0, 200), item.qty, input.comment, actor.id, responsible.id, item.refillAmount ?? null, item.refillOps],
      );
    }
    if (!item.cartridge && (await deviceTypeName(db, deviceId)) === PRINTER_TYPE) {
      // Пробег при приёме обязателен: 0, если счётчика нет. Запись в журнал техники, видна в заявке и в карточке устройства
      if (item.counter == null) throw new HttpError(400, 'Укажите пробег принтера (0, если счётчика нет)');
      await assertCounterNotLess(db, deviceId, item.counter);
      await db.query(
        `INSERT INTO device_works (client_id, device_id, order_id, kind, title, qty, counter, created_by, performer_id)
         VALUES ($1, $2, $3, 'service', 'Пробег при приёме', 1, $4, $5, $5)`,
        [clientId, deviceId, orderId, item.counter, actor.id],
      );
    }
    await createTask(
      db,
      actor,
      {
        title: stageTaskTitle(startStage, title, number),
        description: `Клиент: ${client.name}.`,
        assigneeId: responsible.id,
        orderId,
        clientId,
        startAt: new Date().toISOString(),
        dueAt: due.toISOString(),
        deadlineAt: null,
        stageId: startStage.id,
      },
      outbox,
    );
    orderIds.push(orderId);
    orderNumbers.push(number);
  }

  if (input.attachmentIds.length) {
    await db.query(
      `UPDATE attachments SET order_id = $1, client_id = $2
        WHERE id = ANY ($3) AND uploaded_by = $4 AND order_id IS NULL`,
      [orderIds[0], clientId, input.attachmentIds, actor.id],
    );
  }

  outbox.touch('orders', 'clients', 'dashboard');
  return { batchId: batch!.id, orderIds, orderNumbers, receiptUrl: `/api/documents/receipt/${batch!.id}.pdf` };
}

interface OrderRow {
  id: number;
  number: string;
  stage_id: number;
  responsible_id: number | null;
  accepted_by: number | null;
  device_id: number;
  client_id: number;
}

/** Кто участвовал в заявке: приёмщик, нынешний и все прошлые ответственные, а также те, кто передавал её дальше. */
async function orderParticipantIds(db: Db, orderId: number): Promise<number[]> {
  const rows = await many<{ id: number }>(
    `SELECT accepted_by AS id FROM orders WHERE id = $1 AND accepted_by IS NOT NULL
     UNION SELECT responsible_id FROM orders WHERE id = $1 AND responsible_id IS NOT NULL
     UNION SELECT responsible_id FROM order_history WHERE order_id = $1 AND responsible_id IS NOT NULL
     UNION SELECT from_user_id FROM order_history WHERE order_id = $1 AND from_user_id IS NOT NULL`,
    [orderId],
    db,
  );
  return rows.map((r) => r.id);
}

async function lockOrder(db: Db, id: number) {
  const o = await one<OrderRow>('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id], db);
  if (!o) throw new HttpError(404, 'Заявка не найдена');
  return o;
}

/**
 * Что должно быть сделано, чтобы закрыть этап. Ремонт закрывают только с записанной работой, согласование (если клиент не отказался) —
 * с согласованными сроком и суммой. В ответе есть `need`: по нему экран подсвечивает нужное место.
 */
async function assertStageReady(db: Db, orderId: number, code: string | undefined, declined: boolean) {
  if (code === 'repair') {
    const w = await one(`SELECT 1 FROM device_works w WHERE w.order_id = $1 AND ${NOT_MILEAGE_ROW} LIMIT 1`, [orderId], db);
    if (!w) throw new HttpError(409, 'Сначала запишите, какая работа сделана: без записи ремонт закрыть нельзя', { need: 'works' });
  }
  if (code === 'approval' && !declined) {
    const o = await one<{ agreed_term: string | null; agreed_sum: string | null }>('SELECT agreed_term, agreed_sum FROM orders WHERE id = $1', [orderId], db);
    if (!o?.agreed_term?.trim() || o.agreed_sum == null) {
      throw new HttpError(409, 'Впишите срок и сумму, которые согласовали с клиентом: без них согласование закрыть нельзя', { need: 'agreed' });
    }
  }
}

/**
 * Просроченный этап обычный сотрудник сам не закрывает и заявку с него не переводит: нужно подтверждение директора
 * (задача → «Запросить подтверждение»). Директор, который подтверждает просрочку, двигает заявку без запроса.
 */
export async function assertOverdueConfirmed(db: Db, actor: Actor, orderId: number, stageId: number, message = OVERDUE_CLOSE_MESSAGE) {
  if (await canConfirmOverdue(db, actor.id)) return;
  const t = await one(
    `SELECT 1 FROM tasks t
      WHERE t.order_id = $1 AND t.stage_id = $2 AND t.status = 'open'
        AND ((t.due_at < now() OR t.was_overdue) AND NOT ${TASK_AWAITING_ISSUE}) LIMIT 1`,
    [orderId, stageId],
    db,
  );
  if (t) throw new HttpError(403, message, { need: 'overdue' });
}

/** Срок, сумма, закупка и разговор с клиентом из окна передачи в ремонт. Не переданное поле остаётся как было. */
async function saveAgreedFromAdvance(db: Db, orderId: number, input: AdvanceOrderInput) {
  const has = (v: unknown) => v !== undefined;
  if (!has(input.agreedTerm) && !has(input.agreedSum) && !has(input.agreedPurchase) && !has(input.agreedNote)) return;
  await db.query(
    `UPDATE orders SET
        agreed_term = CASE WHEN $2::boolean THEN $3 ELSE agreed_term END,
        agreed_sum = CASE WHEN $4::boolean THEN $5::numeric ELSE agreed_sum END,
        agreed_purchase = CASE WHEN $6::boolean THEN $7::numeric ELSE agreed_purchase END,
        agreed_note = CASE WHEN $8::boolean THEN $9 ELSE agreed_note END,
        updated_at = now()
      WHERE id = $1`,
    [
      orderId,
      has(input.agreedTerm), input.agreedTerm ?? null,
      has(input.agreedSum), input.agreedSum ?? null,
      has(input.agreedPurchase), input.agreedPurchase ?? null,
      has(input.agreedNote), input.agreedNote ?? null,
    ],
  );
}

export async function advanceOrder(
  db: Db,
  actor: Actor,
  orderId: number,
  input: AdvanceOrderInput,
  outbox: Outbox,
  opts: { skipChecks?: boolean } = {},
) {
  const order = await lockOrder(db, orderId);
  const stages = await activeStages(db);
  const current = stages.find((s) => s.id === order.stage_id);
  if (current?.isFinal) throw new HttpError(409, 'Заявка уже выдана');
  const naiveNext = nextStageOf(stages, order.stage_id);
  let next = nextStageFor(stages, order.stage_id, await deviceTypeName(db, order.device_id));
  if (!next) throw new HttpError(409, 'Дальше этапов нет');
  if (input.declined) {
    // Заказчик не согласовал ремонт: из «Согласования» сразу в «Готово», этап ремонта пропускаем.
    if (current?.code !== 'approval') throw new HttpError(409, 'Отказ без ремонта возможен только на согласовании');
    next = nextStageOf(stages, next.id);
    if (!next) throw new HttpError(409, 'Дальше этапов нет');
  }
  if (next.isFinal && !input.deviceReturned) {
    throw new HttpError(400, 'Отметьте, что техника возвращена клиенту, иначе заявку закрыть нельзя');
  }
  if (input.toStageId !== next.id && input.toStageId !== naiveNext?.id) {
    throw new HttpError(409, `Этапы идут строго по порядку: следующий — «${next.name}».`, { nextStageId: next.id });
  }
  if (!canAdvanceOrder(actor, order)) throw forbidden('Перевести заявку может ответственный или руководитель');
  if (!opts.skipChecks) {
    await assertOverdueConfirmed(db, actor, orderId, order.stage_id);
    // Согласованное вносят прямо в окне передачи в ремонт: записываем до проверки, второй раз вписывать не нужно
    if (current?.code === 'approval' && !input.declined) await saveAgreedFromAdvance(db, orderId, input);
    await assertStageReady(db, orderId, current?.code, Boolean(input.declined));
    if (next.code === 'ready') await assertCounterRecorded(db, orderId, order.device_id);
  }

  const responsible = await assertActiveUser(db, input.responsibleId);
  const ws = await getWorkSettings(db);
  // На выдачу готовой техники дан месяц, если срок не назвали (его можно поменять в задаче)
  const due = next.isFinal ? null : await normalizeDue(db, input.dueAt ?? (next.code === 'ready' ? monthAhead() : defaultDue(ws)).toISOString());

  // Закрываем текущий этап и его задачу. Если задачу ставил другой сотрудник, он получит уведомление.
  await db.query('UPDATE order_history SET finished_at = now() WHERE order_id = $1 AND finished_at IS NULL', [orderId]);
  const openStageTasks = await many<{ id: number }>(
    `SELECT id FROM tasks WHERE order_id = $1 AND stage_id IS NOT NULL AND status = 'open'`,
    [orderId],
    db,
  );
  if (openStageTasks.length) {
    await closeTasks(
      db,
      actor,
      openStageTasks.map((t) => t.id),
      input.comment,
      outbox,
    );
  }

  await db.query(
    `INSERT INTO order_history (order_id, stage_id, responsible_id, from_user_id, due_at, comment, finished_at, outcome)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      orderId,
      next.id,
      responsible.id,
      actor.id,
      due,
      input.comment,
      next.isFinal ? new Date() : null,
      next.code === 'ready' ? (input.declined ? 'declined' : 'repaired') : null,
    ],
  );
  await db.query(
    `UPDATE orders SET stage_id = $2, responsible_id = $3, stage_started_at = now(), stage_due_at = $4,
            estimated_cost = coalesce($5, estimated_cost), updated_at = now(),
            issued_at = CASE WHEN $6 THEN now() ELSE issued_at END,
            device_returned_at = CASE WHEN $6 THEN now() ELSE device_returned_at END,
            outcome = CASE WHEN $7 THEN 'declined' WHEN $8 THEN 'repaired' ELSE outcome END
      WHERE id = $1`,
    [
      orderId,
      next.id,
      responsible.id,
      due,
      input.estimatedCost ?? input.agreedSum ?? null,
      next.isFinal,
      Boolean(input.declined),
      next.code === 'ready' && !input.declined,
    ],
  );

  const title = await deviceTitle(db, order.device_id);
  if (!next.isFinal) {
    await createTask(
      db,
      actor,
      {
        title: stageTaskTitle(next, title, order.number),
        description: input.comment,
        assigneeId: responsible.id,
        orderId,
        clientId: order.client_id,
        startAt: new Date().toISOString(),
        dueAt: due!.toISOString(),
        deadlineAt: null,
        stageId: next.id,
      },
      outbox,
    );
  }
  if (
    isReadyStage(stages, next.id) &&
    order.accepted_by &&
    order.accepted_by !== actor.id &&
    order.accepted_by !== responsible.id
  ) {
    outbox.add({
      userId: order.accepted_by,
      type: 'order_ready',
      title: `Готово к выдаче: №${order.number}`,
      body: `${title}. Можно звонить клиенту.`,
      link: `/orders/${orderId}`,
    });
  }
  // Кто вёл заявку раньше, видит, как она идёт дальше. Тем, кто уже получил уведомление по этому действию, второе не шлём.
  const already = new Set(outbox.notices.map((n) => n.userId));
  notifyParticipants(
    outbox,
    (await orderParticipantIds(db, orderId)).filter((u) => !already.has(u)),
    [actor.id, responsible.id],
    {
      type: 'order_stage',
      title: `Заявка №${order.number}: ${next.name}`,
      body: [`Перевёл: ${actor.fullName}. Ответственный: ${responsible.full_name}.`, ...(await orderContext(db, orderId))].join('\n'),
      link: `/orders/${orderId}`,
    },
  );
  outbox.touch('orders', 'dashboard', 'clients');
  return next;
}

/**
 * «Передал не тому»: передавший меняет адресата. Запись об ошибочной передаче заменяется (её нет ни в истории, ни в цепочке задачи
 * этапа, ни в уведомлениях), а не дописывается. Возврат себе открывает прежнюю запись истории.
 */
async function correctOrderReassign(db: Db, actor: Actor, order: OrderRow, input: ReassignOrderInput, outbox: Outbox) {
  const orderId = order.id;
  const h = await one<{ id: number; kind: string; responsible_id: number; started_at: Date; due_at: Date | null }>(
    `SELECT id, kind, responsible_id, started_at, due_at FROM order_history
      WHERE order_id = $1 AND finished_at IS NULL AND from_user_id = $2 AND responsible_id <> $2 ORDER BY id DESC LIMIT 1`,
    [orderId, actor.id],
    db,
  );
  if (!h) throw new HttpError(409, 'Исправлять нечего: вы не передавали эту заявку или она уже принята дальше');
  if (h.responsible_id === input.responsibleId) throw new HttpError(400, 'Заявка уже у этого сотрудника');
  const stage = await one<{ is_final: boolean; name: string }>('SELECT is_final, name FROM stages WHERE id = $1', [order.stage_id], db);
  if (stage?.is_final) throw new HttpError(409, 'Заявка уже выдана');
  const responsible = await assertActiveUser(db, input.responsibleId);
  const due = input.dueAt ? await normalizeDue(db, input.dueAt) : h.due_at;
  if (!due) throw new HttpError(400, 'Укажите срок');
  // Срок сверяется с нынешним сроком этапа, как при обычной передаче: исправление не даёт обойти правило продления.
  const currentDue = await one<{ d: Date | null }>(
    `SELECT coalesce((SELECT t.due_at FROM tasks t WHERE t.order_id = o.id AND t.stage_id = o.stage_id AND t.status = 'open' ORDER BY t.id DESC LIMIT 1), o.stage_due_at) AS d
       FROM orders o WHERE o.id = $1`,
    [orderId],
    db,
  );
  const selfBeforeDue = input.responsibleId === actor.id && !!currentDue?.d && currentDue.d.getTime() >= Date.now();
  if (currentDue?.d && !selfBeforeDue) await assertDueNotLater(db, actor, currentDue.d, due);

  let reverted = false;
  if (h.kind === 'transfer' && responsible.id === actor.id) {
    const prev = await one<{ id: number; responsible_id: number | null }>(
      `SELECT id, responsible_id FROM order_history WHERE order_id = $1 AND id < $2 ORDER BY id DESC LIMIT 1`,
      [orderId, h.id],
      db,
    );
    if (prev && prev.responsible_id === actor.id) {
      await db.query('DELETE FROM order_history WHERE id = $1', [h.id]);
      await db.query('UPDATE order_history SET finished_at = NULL, due_at = $2 WHERE id = $1', [prev.id, due]);
      reverted = true;
    }
  }
  if (!reverted) {
    await db.query(
      `UPDATE order_history SET responsible_id = $2, due_at = $3,
              comment = CASE WHEN kind = 'transfer' THEN $4 ELSE comment END,
              started_at = CASE WHEN kind = 'transfer' THEN now() ELSE started_at END
        WHERE id = $1`,
      [h.id, responsible.id, due, input.comment],
    );
  }
  await db.query(`UPDATE orders SET responsible_id = $2, stage_due_at = $3, updated_at = now() WHERE id = $1`, [orderId, responsible.id, due]);
  await db.query(`INSERT INTO transfer_corrections (order_id, actor_id, wrong_user_id, wrong_comment) VALUES ($1, $2, $3, $4)`, [
    orderId,
    actor.id,
    h.responsible_id,
    null,
  ]);

  const task = await one<{ id: number }>(
    `SELECT id FROM tasks WHERE order_id = $1 AND stage_id = $2 AND status = 'open' ORDER BY id DESC LIMIT 1`,
    [orderId, order.stage_id],
    db,
  );
  const links = [`/orders/${orderId}`];
  if (task) {
    links.push(`/tasks?task=${task.id}`);
    const done = await replaceOpenHandover(db, task.id, actor.id, responsible.id, due, h.kind === 'transfer' ? input.comment : null);
    if (!done) {
      await db.query(`UPDATE task_steps SET assignee_id = $2, due_at = $3 WHERE task_id = $1 AND done_at IS NULL`, [task.id, responsible.id, due]);
    }
    await moveTask(db, task.id, responsible.id, due);
  }
  await retractTransferNotices(
    db,
    links,
    ['order_assigned', 'order_handover', 'order_stage', 'task_assigned', 'task_handover'],
    h.started_at,
  );

  if (responsible.id !== actor.id) {
    const ctx = await orderContext(db, orderId);
    outbox.add({
      userId: responsible.id,
      type: 'order_assigned',
      title: `Вам передали заявку №${order.number}`,
      body: [`От: ${actor.fullName}. Срок — ${formatDateTimeRu(due)}.`, input.comment && `Что уже сделано: ${input.comment}`, ...ctx].filter(Boolean).join('\n'),
      link: `/orders/${orderId}`,
    });
    notifyParticipants(outbox, await orderParticipantIds(db, orderId), [actor.id, responsible.id], {
      type: 'order_handover',
      title: `Заявку №${order.number} передали`,
      body: [`От: ${actor.fullName}. Кому: ${responsible.full_name}.`, input.comment && `Что уже сделано: ${input.comment}`, ...ctx].filter(Boolean).join('\n'),
      link: `/orders/${orderId}`,
    });
  }
  outbox.touch('orders', 'tasks', 'dashboard', 'notifications');
}

/**
 * Закрытие задач этапа само двигает заявку на следующий этап: ответственный остаётся прежним, срок по умолчанию.
 * Согласование (нужно «Согласовано» или «Отказ») и выдача (нужна отметка «техника возвращена») закрываются только в окне этапа.
 * Задачи, которые не относятся к текущему этапу заявки, закрываются как обычные: это делает вызывающий код.
 */
export async function closeStageTasks(db: Db, actor: Actor, ids: number[], comment: string | null, outbox: Outbox) {
  const advanced: number[] = [];
  const needConfirm: number[] = [];
  const blocked: { id: number; message: string; need?: string }[] = [];
  const rows = await many<{ id: number; order_id: number; stage_id: number; overdue: boolean }>(
    `SELECT t.id, t.order_id, t.stage_id, ((t.due_at < now() OR t.was_overdue) AND NOT ${TASK_AWAITING_ISSUE}) AS overdue
       FROM tasks t JOIN orders o ON o.id = t.order_id
      WHERE t.id = ANY ($1) AND t.status = 'open' AND t.stage_id IS NOT NULL AND o.stage_id = t.stage_id ORDER BY t.id`,
    [ids],
    db,
  );
  if (!rows.length) return { advanced, needConfirm, blocked, live: new Set<number>() };
  const stages = await activeStages(db);
  const confirms = await canConfirmOverdue(db, actor.id);
  for (const t of rows) {
    const order = await lockOrder(db, t.order_id);
    // заявку уже подвинули прошлой задачей из этой же пачки
    if (order.stage_id !== t.stage_id) {
      advanced.push(t.id);
      continue;
    }
    const current = stages.find((s) => s.id === order.stage_id);
    const next = nextStageFor(stages, order.stage_id, await deviceTypeName(db, order.device_id));
    if (!canTouchOrderTask(actor, order)) {
      blocked.push({ id: t.id, message: 'Перевести заявку может ответственный или руководитель' });
    } else if (t.overdue && !confirms) {
      needConfirm.push(t.id);
    } else if (current?.code === 'approval') {
      blocked.push({ id: t.id, message: 'Согласование закрывается решением клиента. Откройте задачу, нажмите «Закрыть задачу» и выберите «Согласовано» или «Отказ»', need: 'decision' });
    } else if (!next || next.isFinal) {
      blocked.push({ id: t.id, message: 'Выдача закрывается в окне выдачи. Откройте задачу, нажмите «Закрыть задачу» и отметьте, что техника возвращена клиенту', need: 'issue' });
    } else {
      try {
        await advanceOrder(
          db,
          actor,
          order.id,
          { toStageId: next.id, responsibleId: order.responsible_id ?? actor.id, dueAt: null, comment, estimatedCost: null, declined: false },
          outbox,
        );
        advanced.push(t.id);
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        blocked.push({ id: t.id, message: e.message, need: typeof e.extra?.need === 'string' ? e.extra.need : undefined });
      }
    }
  }
  return { advanced, needConfirm, blocked, live: new Set(rows.map((r) => r.id)) };
}

const canTouchOrderTask = canAdvanceOrder;

/** Передача заявки другому сотруднику без смены этапа (например, диагност → мастер). */
export async function reassignOrder(db: Db, actor: Actor, orderId: number, input: ReassignOrderInput, outbox: Outbox) {
  const order = await lockOrder(db, orderId);
  if (input.correction) return correctOrderReassign(db, actor, order, input, outbox);
  // Передавший заявку тоже может исправить адресата, пока она у того, кому он её отдал
  const handedOverByActor = Boolean(
    await one(
      `SELECT 1 FROM order_history WHERE order_id = $1 AND finished_at IS NULL AND from_user_id = $2 AND responsible_id <> $2`,
      [orderId, actor.id],
      db,
    ),
  );
  if (!(can(actor.role, 'orders.assign') || order.responsible_id === actor.id || handedOverByActor)) {
    throw forbidden('Передать заявку может ответственный или руководитель');
  }
  // Себе заявку передать можно (перенос срока с записью в цепочке); другому — только если она ещё не у него
  const toSelf = input.responsibleId === actor.id;
  if (order.responsible_id === input.responsibleId && !toSelf) throw new HttpError(400, 'Заявка уже у этого сотрудника');
  const stage = await one<{ is_final: boolean; name: string }>(
    'SELECT is_final, name FROM stages WHERE id = $1',
    [order.stage_id],
    db,
  );
  if (stage?.is_final) throw new HttpError(409, 'Заявка уже выдана');
  const responsible = await assertActiveUser(db, input.responsibleId);
  const due = input.dueAt
    ? await normalizeDue(db, input.dueAt)
    : (await one<{ d: Date }>('SELECT stage_due_at AS d FROM orders WHERE id = $1', [orderId], db))!.d;
  // Передавая заявку, срок отодвинуть нельзя: продление согласует директор (то же правило, что у передачи задачи)
  const currentDue = await one<{ d: Date | null }>(
    `SELECT coalesce((SELECT t.due_at FROM tasks t WHERE t.order_id = o.id AND t.stage_id = o.stage_id AND t.status = 'open' ORDER BY t.id DESC LIMIT 1), o.stage_due_at) AS d
       FROM orders o WHERE o.id = $1`,
    [orderId],
    db,
  );
  // Себе передают с любым сроком, пока срок не прошёл; после просрочки срок двигает только директор
  const selfBeforeDue = toSelf && !!currentDue?.d && currentDue.d.getTime() >= Date.now();
  if (currentDue?.d && !selfBeforeDue) await assertDueNotLater(db, actor, currentDue.d, due);

  await db.query('UPDATE order_history SET finished_at = now() WHERE order_id = $1 AND finished_at IS NULL', [orderId]);
  await db.query(
    `INSERT INTO order_history (order_id, kind, stage_id, responsible_id, from_user_id, due_at, comment)
     VALUES ($1, 'transfer', $2, $3, $4, $5, $6)`,
    [orderId, order.stage_id, responsible.id, actor.id, due, input.comment],
  );
  await db.query(`UPDATE orders SET responsible_id = $2, stage_due_at = $3, updated_at = now() WHERE id = $1`, [
    orderId,
    responsible.id,
    due,
  ]);

  // Задача этапа переходит вместе с заявкой — с новым шагом в цепочке.
  const task = await one<{ id: number; title: string }>(
    `SELECT id, title FROM tasks WHERE order_id = $1 AND stage_id = $2 AND status = 'open' ORDER BY id DESC LIMIT 1`,
    [orderId, order.stage_id],
    db,
  );
  if (task) {
    await db.query(`UPDATE task_steps SET done_at = now() WHERE task_id = $1 AND done_at IS NULL`, [task.id]);
    await db.query(`INSERT INTO task_steps (task_id, assignee_id, from_user_id, due_at, comment) VALUES ($1, $2, $3, $4, $5)`, [
      task.id,
      responsible.id,
      actor.id,
      due,
      input.comment,
    ]);
    await moveTask(db, task.id, responsible.id, due);
  }
  const handoverTitle = await deviceTitle(db, order.device_id);
  const ctx = await orderContext(db, orderId);
  // Приёмщик, прошлые ответственные и передававшие заявку тоже получают уведомление, чтобы видеть, как она движется.
  notifyParticipants(outbox, await orderParticipantIds(db, orderId), [actor.id, responsible.id], {
    type: 'order_handover',
    title: `Заявку №${order.number} передали`,
    body: [`От: ${actor.fullName}. Кому: ${responsible.full_name}.`, input.comment && `Что уже сделано: ${input.comment}`, ...ctx].filter(Boolean).join('\n'),
    link: `/orders/${orderId}`,
  });
  if (responsible.id !== actor.id) {
    const title = handoverTitle;
    outbox.add({
      userId: responsible.id,
      type: 'order_assigned',
      title: `Вам передали заявку №${order.number}`,
      body: [`От: ${actor.fullName}.`, due && `Срок — ${formatDateTimeRu(due)}.`, input.comment && `Что уже сделано: ${input.comment}`, ...ctx]
        .filter(Boolean)
        .join('\n'),
      link: `/orders/${orderId}`,
    });
  }
  outbox.touch('orders', 'tasks', 'dashboard');
}

/**
 * Выданная техника вернулась (гарантия или новая поломка): та же заявка открывается заново на диагностике,
 * история остаётся, номер не меняется.
 */
export async function reopenOrder(db: Db, actor: Actor, orderId: number, input: ReopenOrderInput, outbox: Outbox) {
  const order = await lockOrder(db, orderId);
  if (!(can(actor.role, 'orders.advanceAny') || order.responsible_id === actor.id || order.accepted_by === actor.id)) {
    throw forbidden('Открыть заявку заново может приёмщик, ответственный или руководитель');
  }
  const stages = await activeStages(db);
  const current = stages.find((s) => s.id === order.stage_id);
  if (!current?.isFinal) throw new HttpError(409, 'Заявка ещё в работе, открывать заново не нужно');
  const entry = stages[1];
  if (!entry) throw new HttpError(500, 'В справочнике нет этапа для повторной диагностики');
  const responsible = await assertActiveUser(db, input.responsibleId);
  const due = await normalizeDue(db, input.dueAt);
  const label = input.reason === 'warranty' ? 'Возврат по гарантии' : 'Новая поломка';
  const note = [label, input.comment].filter(Boolean).join('. ');

  await db.query(
    `INSERT INTO order_history (order_id, kind, stage_id, responsible_id, from_user_id, due_at, comment)
     VALUES ($1, 'reopen', $2, $3, $4, $5, $6)`,
    [orderId, entry.id, responsible.id, actor.id, due, note],
  );
  await db.query(
    `UPDATE orders SET stage_id = $2, responsible_id = $3, stage_started_at = now(), stage_due_at = $4,
            issued_at = NULL, device_returned_at = NULL, outcome = NULL, reopen_count = reopen_count + 1, updated_at = now()
      WHERE id = $1`,
    [orderId, entry.id, responsible.id, due],
  );
  const title = await deviceTitle(db, order.device_id);
  await createTask(
    db,
    actor,
    {
      title: stageTaskTitle(entry, title, order.number),
      description: note,
      assigneeId: responsible.id,
      orderId,
      clientId: order.client_id,
      startAt: new Date().toISOString(),
      dueAt: due.toISOString(),
      deadlineAt: null,
      stageId: entry.id,
    },
    outbox,
  );
  notifyParticipants(outbox, await orderParticipantIds(db, orderId), [actor.id, responsible.id], {
    type: 'order_reopened',
    title: `Заявка №${order.number} открыта заново`,
    body: `${title}. ${note}. Ответственный: ${responsible.full_name}.`,
    link: `/orders/${orderId}`,
  });
  outbox.touch('orders', 'tasks', 'dashboard', 'clients');
}

/**
 * Возврат на этап назад: ошибка или нужно доделать. Причина обязательна. Задача текущего этапа закрывается с этой причиной,
 * на предыдущем этапе ставится новая задача. Сейчас это может сделать любой сотрудник; позже, возможно, ограничим ответственным и директором.
 */
export async function stepBackOrder(db: Db, actor: Actor, orderId: number, input: StepBackOrderInput, outbox: Outbox) {
  const order = await lockOrder(db, orderId);
  const stages = await activeStages(db);
  const current = stages.find((s) => s.id === order.stage_id);
  if (current?.isFinal) throw new HttpError(409, 'Заявка уже выдана: её можно открыть заново');
  const prev = prevStageFor(stages, order.stage_id, await deviceTypeName(db, order.device_id));
  if (!prev) throw new HttpError(409, 'Дальше назад идти некуда: это первый рабочий этап');
  // Возврат закрывает задачу этапа и обнуляет срок: у просроченного этапа это тот же обход подтверждения, что и перевод вперёд
  await assertOverdueConfirmed(db, actor, orderId, order.stage_id, 'Этап просрочен: вернуть заявку назад может только директор. Попросите его');
  const responsible = await assertActiveUser(db, input.responsibleId);
  const ws = await getWorkSettings(db);
  const due = await normalizeDue(db, input.dueAt ?? defaultDue(ws).toISOString());
  const note = `Возврат с этапа «${current?.name ?? '—'}»: ${input.comment}`;

  // Текущий этап закрываем; «Итог: отремонтировано» с него снимаем, чтобы отчёты не считали его дважды
  await db.query('UPDATE order_history SET finished_at = now(), outcome = NULL WHERE order_id = $1 AND finished_at IS NULL', [orderId]);
  const openStageTasks = await many<{ id: number }>(
    `SELECT id FROM tasks WHERE order_id = $1 AND stage_id IS NOT NULL AND status = 'open'`,
    [orderId],
    db,
  );
  if (openStageTasks.length) {
    await closeTasks(db, actor, openStageTasks.map((t) => t.id), `Возврат на этап «${prev.name}»: ${input.comment}`, outbox);
  }
  await db.query(
    `INSERT INTO order_history (order_id, kind, stage_id, responsible_id, from_user_id, due_at, comment)
     VALUES ($1, 'back', $2, $3, $4, $5, $6)`,
    [orderId, prev.id, responsible.id, actor.id, due, input.comment],
  );
  await db.query(
    `UPDATE orders SET stage_id = $2, responsible_id = $3, stage_started_at = now(), stage_due_at = $4,
            outcome = NULL, updated_at = now()
      WHERE id = $1`,
    [orderId, prev.id, responsible.id, due],
  );
  const title = await deviceTitle(db, order.device_id);
  await createTask(
    db,
    actor,
    {
      title: stageTaskTitle(prev, title, order.number),
      description: note,
      assigneeId: responsible.id,
      orderId,
      clientId: order.client_id,
      startAt: new Date().toISOString(),
      dueAt: due.toISOString(),
      deadlineAt: null,
      stageId: prev.id,
    },
    outbox,
  );
  const already = new Set(outbox.notices.map((n) => n.userId));
  notifyParticipants(
    outbox,
    (await orderParticipantIds(db, orderId)).filter((u) => !already.has(u)),
    [actor.id, responsible.id],
    {
      type: 'order_stage',
      title: `Заявка №${order.number} вернулась на этап «${prev.name}»`,
      body: [`Вернул: ${actor.fullName}. Ответственный: ${responsible.full_name}.`, `Причина: ${input.comment}`, ...(await orderContext(db, orderId))].join('\n'),
      link: `/orders/${orderId}`,
    },
  );
  outbox.touch('orders', 'tasks', 'dashboard', 'clients');
  return prev;
}
