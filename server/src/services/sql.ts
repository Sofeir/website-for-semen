import { CARTRIDGE_TYPES } from '@sd/shared';
/** Общие SQL-фрагменты для списков: одинаковые поля в заявках, задачах, карточке клиента. */

/**
 * Задача этапа «Готово»: техника сделана и ждёт выдачи (на выдачу дан месяц). Пока срок не вышел, она не считается просроченной,
 * у неё отдельный статус «Ожидает выдачи». Когда месяц прошёл, это обычная просрочка: директор получает уведомление.
 * Условие для задачи с псевдонимом `t`.
 */
export const TASK_AWAITING_ISSUE = `(t.status = 'open' AND t.due_at >= now() AND EXISTS (SELECT 1 FROM stages ws WHERE ws.id = t.stage_id AND ws.code = 'ready'))`;

/** Открытая просроченная задача (кроме ожидающих выдачи). Для псевдонима `t`. */
export const TASK_OVERDUE = `(t.status = 'open' AND (t.due_at < now() OR t.was_overdue) AND NOT ${TASK_AWAITING_ISSUE})`;

/**
 * Задача не относится к заявке на картриджи. Картриджей много, и их задачи этапов закрывали бы всё в «Задачах», «Сегодня» и календаре.
 * Сами заявки на картриджи остаются в «Заявках» и на странице «Картриджи». Для псевдонима `t`.
 */
export const CARTRIDGE_TYPES_SQL = `(${CARTRIDGE_TYPES.map((t) => `'${t}'`).join(', ')})`;
export const TASK_NOT_CARTRIDGE = `NOT EXISTS (SELECT 1 FROM orders co JOIN devices cd ON cd.id = co.device_id JOIN device_types cdt ON cdt.id = cd.device_type_id
   WHERE co.id = t.order_id AND cdt.name IN ${CARTRIDGE_TYPES_SQL})`;

/** То же для заявки (псевдоним `o`): заявка не на картриджи. Подходит там, где нет присоединённого типа техники. */
export const ORDER_NOT_CARTRIDGE = `NOT EXISTS (SELECT 1 FROM devices cd2 JOIN device_types cdt2 ON cdt2.id = cd2.device_type_id
   WHERE cd2.id = o.device_id AND cdt2.name IN ${CARTRIDGE_TYPES_SQL})`;
/** Заявка на картриджи (псевдоним `o`). */
export const ORDER_IS_CARTRIDGE = `EXISTS (SELECT 1 FROM devices cd3 JOIN device_types cdt3 ON cdt3.id = cd3.device_type_id
   WHERE cd3.id = o.device_id AND cdt3.name IN ${CARTRIDGE_TYPES_SQL})`;

export const DEVICE_TITLE =`concat_ws(' ', dt.name, coalesce(b.name, d.brand_text), coalesce(m.name, d.model_text))`;

/** Запись пробега в журнале (при приёме или «Показания счётчика») — это не выполненная работа: в отчёты, счёт работ и условие закрытия ремонта она не входит. Псевдоним таблицы device_works: w. */
export const NOT_MILEAGE_ROW = `NOT (w.kind = 'service' AND w.counter IS NOT NULL AND w.title IN ('Пробег при приёме', 'Показания счётчика'))`;

export const ORDER_SELECT = `
  SELECT o.id, o.number,
         o.client_id AS "clientId", concat_ws(', ', c.name, br.name) AS "clientName", c.kind AS "clientKind", c.phone AS "clientPhone",
         o.branch_id AS "branchId", br.name AS "branchName",
         ${DEVICE_TITLE} AS "deviceTitle", dt.name AS "deviceType", d.serial,
         coalesce(nullif(concat_ws(', ',
           (SELECT string_agg(f.name, ', ' ORDER BY f.sort, f.name) FROM faults f WHERE f.id = ANY (o.fault_ids)),
           o.fault_text), ''), '—') AS fault,
         o.stage_id AS "stageId", s.code AS "stageCode", s.name AS "stageName", s.sort AS "stageSort", s.color AS "stageColor",
         o.responsible_id AS "responsibleId", u.full_name AS "responsibleName", o.accepted_by AS "acceptedById",
         o.stage_started_at AS "stageStartedAt", o.stage_due_at AS "stageDueAt",
         o.created_at AS "createdAt", o.issued_at AS "issuedAt", o.outcome,
         o.agreed_sum::float8 AS "agreedSum",
         (SELECT w.counter FROM device_works w WHERE w.order_id = o.id AND w.counter IS NOT NULL ORDER BY w.done_at, w.id LIMIT 1) AS "intakeCounter",
         (SELECT count(*)::int FROM acts ac WHERE ac.order_id = o.id) AS "actsCount",
         (o.stage_due_at IS NOT NULL AND o.stage_due_at < now() AND NOT s.is_final) AS overdue
    FROM orders o
    JOIN clients c ON c.id = o.client_id
    LEFT JOIN client_branches br ON br.id = o.branch_id
    JOIN devices d ON d.id = o.device_id
    JOIN device_types dt ON dt.id = d.device_type_id
    LEFT JOIN brands b ON b.id = d.brand_id
    LEFT JOIN models m ON m.id = d.model_id
    JOIN stages s ON s.id = o.stage_id
    LEFT JOIN users u ON u.id = o.responsible_id`;

export const TASK_SELECT = `
  SELECT t.id, t.title, t.description, t.status,
         t.assignee_id AS "assigneeId",
         ARRAY(SELECT ta.user_id FROM task_assignees ta WHERE ta.task_id = t.id ORDER BY (ta.user_id <> t.assignee_id), ta.user_id) AS "assigneeIds",
         (SELECT string_agg(au.full_name, ', ' ORDER BY (au.id <> t.assignee_id), au.full_name)
            FROM task_assignees ta JOIN users au ON au.id = ta.user_id WHERE ta.task_id = t.id) AS "assigneeName",
         t.creator_id AS "creatorId", uc.full_name AS "creatorName",
         t.order_id AS "orderId", o.number AS "orderNumber",
         (SELECT concat_ws(' ', dt.name, coalesce(b.name, d.brand_text), coalesce(m.name, d.model_text))
            FROM devices d JOIN device_types dt ON dt.id = d.device_type_id
            LEFT JOIN brands b ON b.id = d.brand_id LEFT JOIN models m ON m.id = d.model_id WHERE d.id = o.device_id) AS "deviceTitle",
         coalesce(t.client_id, o.client_id) AS "clientId", concat_ws(', ', c.name, brt.name) AS "clientName",
         coalesce(t.branch_id, o.branch_id) AS "branchId",
         t.start_at AS "startAt", t.due_at AS "dueAt", t.deadline_at AS "deadlineAt",
         t.closed_at AS "closedAt", ucl.full_name AS "closedByName", t.close_comment AS "closeComment",
         (t.stage_id IS NOT NULL) AS "isStageTask", t.stage_id AS "stageId", (SELECT sg.name FROM stages sg WHERE sg.id = t.stage_id) AS "stageName",
         (uc.role = 'customer') AS "fromCustomer",
         (SELECT count(*)::int FROM task_checklist_items ci WHERE ci.task_id = t.id) AS "checklistTotal",
         (SELECT count(*)::int FROM task_checklist_items ci WHERE ci.task_id = t.id AND ci.done) AS "checklistDone",
         t.is_visit AS "isVisit", t.visit_mode AS "visitMode",
         t.kind_id AS "kindId", tk.name AS "kindName", tk.color AS "kindColor",
         ARRAY(SELECT tw.user_id FROM task_watchers tw WHERE tw.task_id = t.id ORDER BY tw.user_id) AS "watcherIds",
         (SELECT string_agg(wu.full_name, ', ' ORDER BY wu.full_name)
            FROM task_watchers tw JOIN users wu ON wu.id = tw.user_id WHERE tw.task_id = t.id) AS "watcherName",
         ${TASK_OVERDUE} AS overdue, ${TASK_AWAITING_ISSUE} AS "awaitingIssue",
         t.confirm_kind AS "confirmKind", t.confirm_comment AS "confirmComment", ucb.full_name AS "confirmByName",
         t.confirm_at AS "confirmAt", t.confirm_due AS "confirmDue"
    FROM tasks t
    JOIN users ua ON ua.id = t.assignee_id
    JOIN users uc ON uc.id = t.creator_id
    LEFT JOIN task_kinds tk ON tk.id = t.kind_id
    LEFT JOIN users ucl ON ucl.id = t.closed_by
    LEFT JOIN users ucb ON ucb.id = t.confirm_by
    LEFT JOIN orders o ON o.id = t.order_id
    LEFT JOIN clients c ON c.id = coalesce(t.client_id, o.client_id)
    LEFT JOIN client_branches brt ON brt.id = coalesce(t.branch_id, o.branch_id)`;

export const DEVICE_SELECT = `
  SELECT d.id, d.client_id AS "clientId", d.device_type_id AS "deviceTypeId", dt.name AS "deviceType",
         d.brand_id AS "brandId", coalesce(b.name, d.brand_text) AS brand,
         d.model_id AS "modelId", coalesce(m.name, d.model_text) AS model,
         d.serial, ${DEVICE_TITLE} AS title, d.inventory_no AS "inventoryNo", d.location, d.parent_id AS "parentId",
         d.user_contact_id AS "userContactId", duc.full_name AS "userName", duc.phone AS "userPhone", duc.position AS "userPosition"
    FROM devices d
    JOIN device_types dt ON dt.id = d.device_type_id
    LEFT JOIN brands b ON b.id = d.brand_id
    LEFT JOIN models m ON m.id = d.model_id
    LEFT JOIN client_contacts duc ON duc.id = d.user_contact_id`;

/** Запись журнала работ: кто делал, сколько стоило, какая деталь и гарантия. */
export const WORK_SELECT = `
  SELECT w.id, w.client_id AS "clientId", w.device_id AS "deviceId", w.order_id AS "orderId", o.number AS "orderNumber",
         w.kind, w.title, w.qty, w.counter, w.note, w.done_at AS "doneAt", u.full_name AS "createdByName",
         w.performer_id AS "performerId", coalesce(pu.full_name, u.full_name) AS "performerName",
         w.amount::float8 AS amount, w.purchase_price::float8 AS "purchasePrice", w.part_brand AS "partBrand", w.part_spec AS "partSpec",
         w.warranty_months AS "warrantyMonths", w.resource, w.ops
    FROM device_works w
    LEFT JOIN orders o ON o.id = w.order_id
    LEFT JOIN users u ON u.id = w.created_by
    LEFT JOIN users pu ON pu.id = w.performer_id`;

export const CLIENT_FIELDS = `
  c.id, c.kind, c.name, c.phone, c.phone2, c.email, c.address, c.inn, c.kpp,
  c.contact_person AS "contactPerson", c.note, c.created_at AS "createdAt"`;

/** Экранирует % и _ для ILIKE. */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (m) => '\\' + m);

/** Сотрудник — один из ответственных за задачу. `t` — псевдоним таблицы tasks, `p` — параметр с id сотрудника. */
export const isAssignee = (t: string, p: string) =>
  `EXISTS (SELECT 1 FROM task_assignees ta WHERE ta.task_id = ${t}.id AND ta.user_id = ${p})`;

/**
 * Заявка видна сотруднику, если он её ведёт или вёл раньше, или у него (от него) есть задача по ней.
 * `o` — псевдоним таблицы orders, `p` — параметр с id сотрудника.
 */
export const orderAccess = (o: string, p: string) =>
  `(${o}.responsible_id = ${p}
    OR EXISTS (SELECT 1 FROM order_history oh WHERE oh.order_id = ${o}.id AND oh.responsible_id = ${p})
    OR EXISTS (SELECT 1 FROM tasks ot WHERE ot.order_id = ${o}.id AND (${isAssignee('ot', p)} OR ot.creator_id = ${p})))`;

/** Сотрудник наблюдает за задачей. */
export const isWatcher = (t: string, p: string) =>
  `EXISTS (SELECT 1 FROM task_watchers tw WHERE tw.task_id = ${t}.id AND tw.user_id = ${p})`;

/** Задача видна, если сотрудник её исполнитель, наблюдатель, постановщик или был в цепочке передачи. */
export const taskAccess = (t: string, p: string) =>
  `(${isAssignee(t, p)} OR ${isWatcher(t, p)} OR ${t}.creator_id = ${p}
    OR EXISTS (SELECT 1 FROM task_steps ts WHERE ts.task_id = ${t}.id AND ts.assignee_id = ${p}))`;
