import { z } from 'zod';
import { STAFF_ROLES } from './roles';
import { weakPasswordReason } from './password';
import { CARTRIDGE_MODEL_MESSAGE, CARTRIDGE_MODEL_RE, normalizeCartridgeModel } from './cartridge';

const text = (max = 255) => z.string().trim().max(max);
/** Новый пароль: от 8 символов и не из тех, что подбирают первыми. */
const newPassword = z
  .string()
  .min(8, 'Пароль от 8 символов')
  .max(200)
  .superRefine((v, ctx) => {
    const reason = weakPasswordReason(v);
    if (reason) ctx.addIssue({ code: 'custom', message: reason });
  });
/** Необязательный текст: пустая строка превращается в null. */
const optionalText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));
/** Поле, которое не передали, остаётся `undefined` (значит «не менять»); пустая строка превращается в null. */
const patchText = (max = 2000) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v ? v : null));
const optionalEmail = z
  .union([z.literal(''), z.string().trim().email('Проверьте почту').max(200)])
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const id = z.coerce.number().int().positive();
const optionalId = z.preprocess(
  (v) => (v === '' || v === 0 || v === '0' ? null : v),
  z.coerce.number().int().positive().optional().nullable(),
);
export const isoDate = z.string().datetime({ offset: true, message: 'Укажите дату и время' });

// ---------- Вход ----------

export const loginSchema = z.object({
  login: text(64).min(1, 'Введите логин'),
  password: z.string().min(1, 'Введите пароль').max(200),
  remember: z.boolean().optional().default(false),
});
export type LoginInput = z.infer<typeof loginSchema>;

// ---------- Клиенты ----------

export const CLIENT_KINDS = ['person', 'legal'] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];
export const CLIENT_KIND_LABELS: Record<ClientKind, string> = { person: 'Физлицо', legal: 'Юрлицо' };

export const clientSchema = z
  .object({
    kind: z.enum(CLIENT_KINDS),
    name: text(200).min(2, 'Укажите имя или название'),
    phone: optionalText(32),
    phone2: optionalText(32),
    email: z
      .union([z.literal(''), z.string().trim().email('Проверьте почту').max(200)])
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    address: optionalText(300),
    inn: z
      .string()
      .trim()
      .regex(/^(\d{10}|\d{12})?$/, 'ИНН — 10 или 12 цифр')
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    kpp: z
      .string()
      .trim()
      .regex(/^(\d{9})?$/, 'КПП — 9 цифр')
      .optional()
      .nullable()
      .transform((v) => (v ? v : null)),
    contactPerson: optionalText(200),
    note: optionalText(2000),
  })
  .superRefine((v, ctx) => {
    const digits = (v.phone || '').replace(/\D/g, '');
    if (v.kind === 'person' && (digits.length < 10 || digits.length > 11)) {
      ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Телефон: 10–11 цифр' });
    }
  });
export type ClientInput = z.infer<typeof clientSchema>;

// ---------- Приём ----------

export const deviceSchema = z.object({
  id: optionalId,
  deviceTypeId: id,
  brandId: optionalId,
  brandText: optionalText(100),
  modelId: optionalId,
  modelText: optionalText(150),
  serial: optionalText(100),
});
export type DeviceInput = z.infer<typeof deviceSchema>;

/** Из чего состояла заправка картриджа. */
export const REFILL_OPS = ['refill', 'reload', 'cleaning', 'drum', 'roller', 'corotron', 'chip', 'blade'] as const;
export type RefillOp = (typeof REFILL_OPS)[number];
export const REFILL_OP_LABELS: Record<RefillOp, string> = {
  refill: 'Заправка',
  reload: 'Перезаправка',
  cleaning: 'Чистка',
  drum: 'Замена фотобарабана',
  roller: 'Замена ролика заряда',
  corotron: 'Замена коротрона',
  chip: 'Замена чипа',
  blade: 'Замена ракеля',
};
/** Что отмечают у картриджа и у драм-юнита: драм-юнит не заправляют, вместо ролика заряда у него коротрон. */
export const refillOpsFor = (drumUnit: boolean) => REFILL_OPS.filter((o) => !(drumUnit ? ['refill', 'reload', 'roller'] : ['corotron']).includes(o));

export const intakeDeviceSchema = z.object({
  device: deviceSchema,
  faultIds: z.array(id).max(20).default([]),
  faultText: optionalText(1000),
  appearance: z.array(text(100)).max(40).default([]),
  appearanceNote: optionalText(500),
  kit: z.array(text(100)).max(40).default([]),
  kitNote: optionalText(500),
  devicePassword: optionalText(200),
  department: optionalText(120),
  /** Пробег принтера или МФУ при приёме, листов: попадает в журнал техники. */
  counter: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(0).max(100_000_000).nullable()).optional(),
  /** Приём картриджей упрощённой формой: модель, количество и что делали. Заправка записывается в работы. */
  cartridge: z.boolean().optional(),
  qty: z.coerce.number().int().min(1, 'Минимум 1').max(999, 'Не больше 999').default(1),
  refillOps: z.array(z.enum(REFILL_OPS)).default(['refill']),
  refillAmount: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().min(0).max(10_000_000).nullable()).optional(),
});
export type IntakeDeviceInput = z.infer<typeof intakeDeviceSchema>;

export const fleetRowSchema = z.object({
  department: text(120).min(1, 'Отдел'),
  pcCount: z.coerce.number().int().min(0).max(100000),
  mfuCount: z.coerce.number().int().min(0).max(100000),
  reserve: z.boolean().default(false),
  ssdCheck: z.boolean().default(false),
  note: optionalText(500),
});
export const fleetSchema = z.object({ rows: z.array(fleetRowSchema).max(200) });
export type FleetRow = z.infer<typeof fleetRowSchema>;

export const intakeSchema = z
  .object({
    clientKind: z.enum(CLIENT_KINDS),
    clientId: optionalId,
    newClient: clientSchema.optional().nullable(),
    devices: z.array(intakeDeviceSchema).min(1, 'Добавьте технику').max(30),
    responsibleId: id,
    dueAt: isoDate,
    comment: optionalText(2000),
    /** Филиал и сотрудник организации, от которого пришла заявка. */
    branch: optionalText(200),
    /** Филиал из карточки контрагента; если у контрагента филиалов нет, пишут текстом в `branch`. */
    branchId: optionalId,
    requesterName: optionalText(200),
    /** Человек из организации, от которого пришла заявка (из подсказок или добавленный на месте). */
    contactId: optionalId,
    /** Пользователь техники: человек из организации, который на ней работает (по умолчанию тот, кто подал заявку). */
    userContactId: optionalId,
    attachmentIds: z.array(id).max(20).default([]),
    fleet: z.array(fleetRowSchema).max(200).optional().nullable(),
  })
  .superRefine((v, ctx) => {
    if (!v.clientId && !v.newClient) {
      ctx.addIssue({ code: 'custom', path: ['clientId'], message: 'Выберите или создайте клиента' });
    }
    v.devices.forEach((d, i) => {
      if (d.cartridge) {
        if (!d.device.modelId && !d.device.modelText?.trim()) {
          ctx.addIssue({ code: 'custom', path: ['devices', i, 'device', 'modelText'], message: 'Напишите модель картриджа' });
        } else if (!d.device.modelId && !CARTRIDGE_MODEL_RE.test(normalizeCartridgeModel(d.device.modelText ?? ''))) {
          ctx.addIssue({ code: 'custom', path: ['devices', i, 'device', 'modelText'], message: CARTRIDGE_MODEL_MESSAGE });
        }
      } else if (!d.faultIds.length && !d.faultText) {
        ctx.addIssue({ code: 'custom', path: ['devices', i, 'faultText'], message: 'Опишите неисправность' });
      }
    });
  });
export type IntakeInput = z.infer<typeof intakeSchema>;

// ---------- Учёт техники ----------

/** Человек организации: ФИО и телефон обязательны, должность нет. */
/** Филиал контрагента: название или город обязательны. */
export const branchSchema = z.object({
  name: text(120).min(2, 'Укажите название или город'),
  address: optionalText(300),
  contactPerson: optionalText(120),
  phone: optionalText(32),
});
export type BranchInput = z.infer<typeof branchSchema>;

export const contactSchema = z.object({
  fullName: text(120).min(2, 'Укажите ФИО'),
  phone: text(32).min(5, 'Укажите телефон'),
  position: optionalText(120),
});
export type ContactInput = z.infer<typeof contactSchema>;

export const WORK_KINDS = ['refill', 'part', 'repair', 'service'] as const;
export type WorkKind = (typeof WORK_KINDS)[number];
export const WORK_KIND_LABELS: Record<WorkKind, string> = {
  refill: 'Заправка картриджа',
  part: 'Замена детали',
  repair: 'Ремонт',
  service: 'Обслуживание',
};

export const deviceInfoSchema = z.object({
  inventoryNo: optionalText(60),
  location: optionalText(200),
  serial: optionalText(100),
  /** Системный блок или ноутбук, в состав рабочего места которого входит эта техника. */
  parentId: optionalId,
  /** Тип, марка и модель. Не переданы — не меняются; марка и модель вписываются текстом, совпавшие со справочником берутся из него. */
  deviceTypeId: optionalId,
  brand: z.string().trim().max(100).optional(),
  model: z.string().trim().max(150).optional(),
});
export type DeviceInfoInput = z.infer<typeof deviceInfoSchema>;

/** Новая единица техники в списке клиента (компьютер, принтер) без заявки на ремонт. */
export const clientDeviceSchema = z.object({
  deviceTypeId: id,
  modelText: optionalText(150),
  inventoryNo: optionalText(60),
  location: optionalText(200),
  hostName: optionalText(100),
  serial: optionalText(100),
});
export type ClientDeviceInput = z.infer<typeof clientDeviceSchema>;

export const deviceWorkSchema = z
  .object({
    clientId: optionalId,
    deviceId: optionalId,
    orderId: optionalId,
    kind: z.enum(WORK_KINDS),
    title: text(200).min(2, 'Что сделано?'),
    qty: z.coerce.number().int().min(1, 'Не меньше 1').max(10000).default(1),
    counter: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(0).max(100_000_000).nullable()).optional(),
    note: optionalText(1000),
    doneAt: isoDate.optional().nullable(),
    /** Кто делал (по умолчанию тот, кто записывает). */
    performerId: optionalId,
    amount: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().min(0).max(10_000_000).nullable()).optional(),
    /** Закупочная цена (необязательно): от неё считается рекомендованная цена продажи. */
    purchasePrice: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().min(0).max(10_000_000).nullable()).optional(),
    partBrand: optionalText(100),
    partSpec: optionalText(100),
    warrantyMonths: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(0).max(120).nullable()).optional(),
    resource: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(1).max(100_000_000).nullable()).optional(),
    ops: z.array(z.enum(REFILL_OPS)).max(REFILL_OPS.length).default([]),
    /** Только для заправки без выбранной заявки: создать новую заявку на этого клиента. */
    newOrder: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.clientId && !v.deviceId && !v.orderId) {
      ctx.addIssue({ code: 'custom', path: ['clientId'], message: 'Не указан клиент или техника' });
    }
    if (v.kind === 'refill' && !CARTRIDGE_MODEL_RE.test(normalizeCartridgeModel(v.title))) {
      ctx.addIssue({ code: 'custom', path: ['title'], message: CARTRIDGE_MODEL_MESSAGE });
    }
  });
export type DeviceWorkInput = z.infer<typeof deviceWorkSchema>;

// ---------- Проверка техники на выезде ----------

export const INSPECTION_KINDS = ['pc', 'printer'] as const;
export type InspectionKind = (typeof INSPECTION_KINDS)[number];
export const INSPECTION_LABELS: Record<InspectionKind, string> = {
  pc: 'Проверка ПК',
  printer: 'Проверка МФУ / принтера',
};

/** Какой чек-лист подходит технике: по названию её типа. Остальной технике (монитор, мышь) проверка не нужна. */
export function inspectionKindOf(deviceType: string): InspectionKind | null {
  const t = deviceType.toLowerCase();
  if (/принтер|мфу/.test(t)) return 'printer';
  if (/компьютер|ноутбук|моноблок|системн|(^|[^а-я])пк([^а-я]|$)/.test(t)) return 'pc';
  return null;
}

/** Состояние проверенной техники по её пунктам: ок, есть замечания, не сделано что-то с замечанием, проверена не до конца. */
export type InspectionStatus = 'ok' | 'warn' | 'bad' | 'partial';

export function inspectionStatus(items: { done: boolean; comment?: string | null }[]): InspectionStatus {
  const remark = (i: { comment?: string | null }) => Boolean(i.comment?.trim());
  if (items.some((i) => !i.done && remark(i))) return 'bad';
  if (items.some(remark)) return 'warn';
  if (items.some((i) => !i.done)) return 'partial';
  return 'ok';
}

export const inspectionSchema = z.object({
  deviceId: id,
  /** Выезд, в рамках которого проведена проверка. */
  taskId: id.nullish(),
  hostName: optionalText(100),
  /** Сотрудник организации, за чьим устройством проводилась проверка. */
  personName: optionalText(150),
  personPhone: optionalText(32),
  counter: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(0).max(100_000_000).nullable()).optional(),
  note: optionalText(1000),
  items: z
    .array(z.object({ title: text(200).min(1), done: z.boolean(), comment: z.string().trim().max(500).nullish() }))
    .max(50, 'Слишком много пунктов'),
});
export type InspectionInput = z.infer<typeof inspectionSchema>;

// ---------- Заявки ----------

/** Что согласовали с клиентом: срок текстом и сумма. */
export const agreedSchema = z.object({
  agreedTerm: optionalText(200),
  /** Что обсуждали с клиентом: озвученная сумма, варианты, чего ждём. */
  agreedNote: optionalText(2000),
  agreedSum: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().min(0).max(10_000_000).nullable()).optional(),
  /** Закупочная цена: необязательна; не передали, значит прежнее значение остаётся. */
  agreedPurchase: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(10_000_000).nullable()).optional(),
});
export type AgreedInput = z.infer<typeof agreedSchema>;

/** Правка заявки после приёма: не переданное поле остаётся как есть. Каждое изменение пишется в журнал правок. */
export const orderEditSchema = z.object({
  faultIds: z.array(id).max(20).optional(),
  faultText: patchText(1000),
  appearance: z.array(text(100)).max(40).optional(),
  appearanceNote: patchText(500),
  kit: z.array(text(100)).max(40).optional(),
  kitNote: patchText(500),
  devicePassword: patchText(200),
  department: patchText(120),
  comment: patchText(2000),
  contactId: z.preprocess((v) => (v === '' || v === 0 ? null : v), z.coerce.number().int().positive().nullable()).optional(),
  branchId: z.preprocess((v) => (v === '' || v === 0 ? null : v), z.coerce.number().int().positive().nullable()).optional(),
  estimatedCost: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().min(0).max(10_000_000).nullable()).optional(),
});
export type OrderEditInput = z.infer<typeof orderEditSchema>;

export const advanceOrderSchema = z.object({
  toStageId: id,
  responsibleId: id,
  dueAt: isoDate.optional().nullable(),
  comment: optionalText(2000),
  estimatedCost: z.coerce.number().min(0).max(10_000_000).optional().nullable(),
  /** Согласование → «Готово» без ремонта: заказчик отказался. */
  declined: z.boolean().optional(),
  /** Обязательна при выдаче: техника физически возвращена клиенту. */
  deviceReturned: z.boolean().optional(),
  /** Согласование → «Ремонт»: то, что согласовали с клиентом, вносится сразу при передаче, отдельно вписывать не нужно. */
  agreedTerm: patchText(200),
  agreedNote: patchText(2000),
  agreedSum: agreedSchema.shape.agreedSum,
  agreedPurchase: agreedSchema.shape.agreedPurchase,
});
export type AdvanceOrderInput = z.infer<typeof advanceOrderSchema>;

/** «Что уже сделано» при передаче: необязательно. Обязательно только когда передачу исправляют («Передал не тому»). */
const handoverText = text(2000).optional().nullable().transform((v) => v ?? '');
const requireWhyOnCorrection = (v: { correction?: boolean; comment: string }, ctx: z.RefinementCtx) => {
  if (v.correction && v.comment.length < 3) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['comment'], message: 'Напишите, почему передача менялась' });
  }
};

export const reassignOrderSchema = z
  .object({
    responsibleId: id,
    dueAt: isoDate.optional().nullable(),
    comment: handoverText,
    /** «Передал не тому»: ошибочная передача заменяется в истории и цепочке, а не дописывается. */
    correction: z.boolean().optional(),
  })
  .superRefine(requireWhyOnCorrection);
export type ReassignOrderInput = z.infer<typeof reassignOrderSchema>;

/** Возврат заявки на этап назад: причина обязательна. */
export const stepBackOrderSchema = z.object({
  responsibleId: id,
  dueAt: isoDate.optional().nullable(),
  comment: text(2000).min(3, 'Напишите причину возврата'),
});
export type StepBackOrderInput = z.infer<typeof stepBackOrderSchema>;

/** Повторное открытие выданной заявки: гарантийный возврат или новая поломка. */
export const reopenOrderSchema = z.object({
  reason: z.enum(['warranty', 'new_fault']),
  responsibleId: id,
  dueAt: isoDate,
  comment: optionalText(2000),
});
export type ReopenOrderInput = z.infer<typeof reopenOrderSchema>;

// ---------- Задачи ----------

export const TASK_KIND_COLORS = ['blue', 'sky', 'teal', 'amber', 'red', 'violet', 'slate'] as const;

export const taskKindSchema = z.object({
  name: text(60).min(2, 'Назовите вид задач'),
  color: z.enum(TASK_KIND_COLORS).default('blue'),
  isActive: z.boolean().optional(),
});
export type TaskKindInput = z.infer<typeof taskKindSchema>;

export const TASK_STATUSES = ['open', 'done', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const taskSchema = z
  .object({
    title: text(200).min(2, 'Назовите задачу'),
    description: optionalText(4000),
    /** Ответственные: можно назначить сразу нескольких. Одиночное assigneeId тоже принимается. */
    assigneeIds: z.array(id).max(50).optional(),
    assigneeId: id.optional(),
    /** Наблюдатели: видят задачу и получают уведомления. */
    watcherIds: z.array(id).max(50).optional(),
    orderId: optionalId,
    clientId: optionalId,
    /** Филиал организации (только для задачи без заявки). */
    branchId: optionalId,
    startAt: isoDate,
    /** Крайний срок задачи. Прежнее отдельное поле «крайний срок» убрано: срок теперь один. */
    dueAt: isoDate,
    /** Причина переноса срока: обязательна, когда срок действующей задачи отодвигает не директор. */
    dueReason: optionalText(500).optional(),
    /** Устарело и игнорируется: принимается только ради старых клиентов. */
    deadlineAt: isoDate.optional().nullable(),
    /** Чек-лист работ (например, на выезде у клиента). Пустые строки отбрасываются. */
    checklist: z.array(z.string().trim().max(300)).max(60).optional(),
    /** Выезд к клиенту: попадает в раздел «Выезды». */
    visit: z.boolean().optional(),
    /** Как проведено обслуживание: выездом к клиенту или удалённо. Учитывается только у выезда (visit). */
    visitMode: z.enum(['onsite', 'remote']).optional(),
    /** Вид задачи. Если не указан, берётся по заявке и выезду: «Техника», «Выезды» или «Общие». */
    kindId: optionalId,
    /** Файлы и фото, загруженные до создания задачи: привязываются к ней при создании. */
    attachmentIds: z.array(id).max(20).optional(),
  })
  .superRefine((v, ctx) => {
    if (!v.assigneeId && !v.assigneeIds?.length) {
      ctx.addIssue({ code: 'custom', path: ['assigneeIds'], message: 'Выберите хотя бы одного ответственного' });
    }
    if (new Date(v.dueAt) < new Date(v.startAt)) {
      ctx.addIssue({ code: 'custom', path: ['dueAt'], message: 'Крайний срок раньше начала' });
    }
  });
export type TaskInput = z.infer<typeof taskSchema>;

/** Список работ на точке клиента — из него собирается чек-лист выезда. */
export const serviceChecklistSchema = z.object({
  items: z.array(z.string().trim().max(300)).max(60),
});

/** График регулярных выездов к клиенту. */
export const servicePlanSchema = z.object({
  everyN: z.coerce.number().int().min(1, 'Хотя бы раз').max(52, 'Не больше 52'),
  unit: z.enum(['week', 'month']),
  nextDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Выберите дату'),
  visitTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional(),
  assigneeId: id,
  isActive: z.boolean().default(true),
});
export type ServicePlanInput = z.infer<typeof servicePlanSchema>;

export const closeTasksSchema = z.object({
  ids: z.array(id).min(1, 'Отметьте задачи').max(200),
  comment: optionalText(2000),
});
export type CloseTasksInput = z.infer<typeof closeTasksSchema>;

export const transferTaskSchema = z
  .object({
    assigneeId: id,
    dueAt: isoDate,
    comment: handoverText,
    /** «Передал не тому»: ошибочная передача заменяется в цепочке, а не дописывается. */
    correction: z.boolean().optional(),
  })
  .superRefine(requireWhyOnCorrection);
export type TransferTaskInput = z.infer<typeof transferTaskSchema>;

/** Вернуть закрытую задачу в работу: причина обязательна, исполнитель увидит её в цепочке и уведомлении. */
export const reopenTaskSchema = z.object({ comment: text(2000).min(3, 'Напишите, что нужно доделать') });
export type ReopenTaskInput = z.infer<typeof reopenTaskSchema>;

// ---------- Акты ----------

export const actItemSchema = z.object({
  serviceId: optionalId,
  name: text(300).min(1, 'Название работы'),
  qty: z.coerce.number().positive('Больше нуля').max(10000),
  price: z.coerce.number().min(0, 'Не меньше нуля').max(10_000_000),
});

export const actSchema = z.object({
  orderId: id,
  items: z.array(actItemSchema).min(1, 'Добавьте хотя бы одну работу').max(100),
  warrantyMonths: z.coerce.number().int().min(0).max(60),
  printRepeatDiscount: z.boolean().default(false),
  note: optionalText(2000),
});
export type ActInput = z.infer<typeof actSchema>;

// ---------- Пользователи и профиль ----------

export const userCreateSchema = z.object({
  login: z
    .string()
    .trim()
    .min(3, 'Минимум 3 символа')
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Латиница, цифры, точка, дефис'),
  fullName: text(120).min(2, 'Имя и фамилия'),
  role: z.enum(STAFF_ROLES),
  /** Телефон сотрудника обязателен: на него придут уведомления в мессенджере. */
  phone: text(32).min(5, 'Укажите телефон'),
  email: optionalEmail,
  position: optionalText(120),
  password: newPassword,
});
export type UserCreateInput = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z.object({
  fullName: text(120).min(2).optional(),
  role: z.enum(STAFF_ROLES).optional(),
  roleConfirmed: z.boolean().optional(),
  confirmsOverdue: z.boolean().optional(),
  phone: optionalText(32),
  email: optionalEmail,
  position: optionalText(120),
  isActive: z.boolean().optional(),
  password: z.union([z.literal(''), newPassword]).optional(),
});
export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

// ---------- Заказчик ----------

/** Самостоятельная регистрация заказчика. Доступ открывает руководитель после проверки. */
export const registerSchema = z.object({
  kind: z.enum(CLIENT_KINDS),
  fullName: text(120).min(2, 'Укажите имя или название организации'),
  contactPerson: optionalText(120),
  phone: text(32).min(6, 'Укажите телефон для связи'),
  email: optionalText(120),
  login: z
    .string()
    .trim()
    .min(3, 'Минимум 3 символа')
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Латиница, цифры, точка, дефис'),
  password: newPassword,
});
export type RegisterInput = z.infer<typeof registerSchema>;

/** Задача от заказчика. Исполнителя и срок по умолчанию выбирает система. */
export const customerTaskSchema = z.object({
  title: text(200).min(2, 'Опишите, что нужно сделать'),
  description: optionalText(4000),
  dueAt: isoDate.optional().nullable(),
});
export type CustomerTaskInput = z.infer<typeof customerTaskSchema>;

export const profileSchema = z.object({
  notifyInApp: z.boolean(),
  notifyTelegram: z.boolean(),
  notifyMax: z.boolean(),
  telegramChatId: optionalText(64),
  maxUserId: optionalText(64),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export const changePasswordSchema = z.object({
  current: z.string().min(1, 'Текущий пароль'),
  next: newPassword,
});

/** Смена своего логина: нужен текущий пароль, чтобы чужой человек за открытым компьютером не мог переименовать учётку. */
export const changeLoginSchema = z.object({
  login: z
    .string()
    .trim()
    .min(3, 'Минимум 3 символа')
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Латиница, цифры, точка, дефис'),
  current: z.string().min(1, 'Введите текущий пароль'),
});
export type ChangeLoginInput = z.infer<typeof changeLoginSchema>;

// ---------- Справочники и настройки ----------

export const DICTIONARIES = [
  'device_types',
  'brands',
  'models',
  'faults',
  'appearance',
  'kit',
  'services',
  'warranties',
  'stages',
  'inspect_pc',
  'inspect_printer',
  'visit_works',
] as const;
export type DictionaryName = (typeof DICTIONARIES)[number];

export const STAGE_COLORS = ['sky', 'violet', 'amber', 'blue', 'teal', 'slate'] as const;

export const dictionaryItemSchema = z.object({
  name: text(200).min(1, 'Название'),
  sort: z.coerce.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
  parentId: optionalId,
  price: z.coerce.number().min(0).max(10_000_000).optional().nullable(),
  priceFrom: z.boolean().optional(),
  months: z.coerce.number().int().min(0).max(60).optional(),
  isDefault: z.boolean().optional(),
  color: z.enum(STAGE_COLORS).optional(),
  slaHours: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 60)
    .optional(),
});
export type DictionaryItemInput = z.infer<typeof dictionaryItemSchema>;

export const companySettingsSchema = z.object({
  name: text(200).min(1, 'Название'),
  legalName: text(300).default(''),
  inn: text(12).default(''),
  kpp: text(9).default(''),
  ogrn: text(15).default(''),
  address: text(300).default(''),
  phone: text(64).default(''),
  email: text(200).default(''),
  site: text(200).default(''),
  workHours: text(200).default(''),
  receiptTerms: z.string().max(6000).default(''),
  actTerms: z.string().max(6000).default(''),
  repeatDiscountText: z.string().max(500).default(''),
});
export type CompanySettings = z.infer<typeof companySettingsSchema>;

export const workSettingsSchema = z
  .object({
    workStart: z.string().regex(/^\d{2}:\d{2}$/, 'ЧЧ:ММ'),
    workEnd: z.string().regex(/^\d{2}:\d{2}$/, 'ЧЧ:ММ'),
    workDays: z.array(z.number().int().min(1).max(7)).min(1, 'Хотя бы один день'),
    defaultDueDays: z.coerce.number().int().min(0).max(30),
  })
  .refine((v) => v.workStart < v.workEnd, { path: ['workEnd'], message: 'Конец раньше начала' });
export type WorkSettings = z.infer<typeof workSettingsSchema>;

export const IMPORT_FIELDS = {
  name: 'Имя / название',
  phone: 'Телефон',
  phone2: 'Доп. телефон',
  email: 'Почта',
  address: 'Адрес',
  inn: 'ИНН',
  contactPerson: 'Контактное лицо',
  note: 'Заметка',
  deviceType: 'Тип техники',
  brand: 'Марка',
  model: 'Модель',
  serial: 'Серийный номер',
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;

export const importCommitSchema = z.object({
  token: z.string().min(10).max(100),
  kind: z.enum(CLIENT_KINDS),
  /** поле системы → индекс колонки файла */
  mapping: z.record(z.string(), z.coerce.number().int().min(0).max(500)),
});
export type ImportCommitInput = z.infer<typeof importCommitSchema>;

// ---------- Напоминания и личные события календаря ----------

/** Напоминания, пока сотрудник ничего не настроил: за сутки, за 2 часа и за 15 минут (в минутах). */
export const DEFAULT_REMINDERS = [1440, 120, 15];

/** Свой набор напоминаний: за сколько минут до срока напомнить. Можно любое число напоминаний. */
export const reminderSettingsSchema = z.object({
  minutes: z.array(z.coerce.number().int().min(1, 'Минимум 1 минута').max(43200, 'Не больше 30 дней')).max(50, 'Не больше 50 напоминаний'),
});
export type ReminderSettingsInput = z.infer<typeof reminderSettingsSchema>;

/** Личное событие в календаре: только для себя, нужно лишь начало. */
export const calendarEventSchema = z.object({
  title: text(200).min(2, 'Назовите событие'),
  note: optionalText(2000),
  startAt: isoDate,
});
export type CalendarEventInput = z.infer<typeof calendarEventSchema>;

// ---------- Закупки ----------

/** Заявка на покупку: что купить, для кого (клиент или организация, по желанию) и кто покупает (по умолчанию тот, кто создал). */
export const purchaseSchema = z.object({
  title: text(200).min(2, 'Напишите, что купить'),
  clientId: z.coerce.number().int().positive().optional().nullable(),
  comment: optionalText(2000),
  buyerId: z.coerce.number().int().positive().optional().nullable(),
});
export type PurchaseInput = z.infer<typeof purchaseSchema>;

/** Шаг закупки (согласовать, отказать, куплено, отвезено, отменить): комментарий по желанию. */
export const purchaseStepSchema = z.object({
  comment: optionalText(2000),
  /** Только при согласовании: директор может назначить другого покупателя. */
  buyerId: z.coerce.number().int().positive().optional().nullable(),
});
export type PurchaseStepInput = z.infer<typeof purchaseStepSchema>;
