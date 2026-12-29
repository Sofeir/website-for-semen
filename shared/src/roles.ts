/** Сотрудники сервис-центра. Заказчик (`customer`) — внешний пользователь, у него свой урезанный кабинет. */
/** `assistant` — сотрудник «только задачи»: видит «Сегодня», свои задачи и календарь, без заявок, клиентов и актов. */
export const STAFF_ROLES = ['admin', 'manager', 'diagnostician', 'master', 'assistant'] as const;
export const ROLES = [...STAFF_ROLES, 'customer'] as const;
export type Role = (typeof ROLES)[number];
export type StaffRole = (typeof STAFF_ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Руководитель системного администрирования',
  manager: 'Директор',
  diagnostician: 'Ведущий инженер',
  master: 'Инженер',
  assistant: 'Сотрудник: только задачи',
  customer: 'Заказчик',
};

/** Что может роль — коротко, для подсказки в «Сотрудниках». Сами права — в PERMISSIONS ниже. */
export const ROLE_RIGHTS: Record<StaffRole, string> = {
  admin: 'Полный доступ, как у директора: все заявки, задачи и акты, сотрудники, роли, справочники, реквизиты и импорт.',
  manager: 'Полный доступ, как у руководителя системного администрирования: принимает технику, видит все заявки, задачи и акты, назначает ответственных, подтверждает заказчиков, управляет сотрудниками, справочниками, реквизитами и импортом.',
  diagnostician:
    'Видит только свои заявки и задачи: где он ответственный, был им или где у него задача. Открывает раздел «Отчёты» по всем клиентам и скачивает выгрузки. Принимает технику, заводит новых клиентов, двигает свои заявки по этапам, оформляет акты, ставит задачи.',
  master: 'То же, что ведущий инженер, кроме раздела «Отчёты»: принимает технику и заводит клиентов, видит только свои заявки и задачи, ведёт свои этапы, оформляет акты, ставит задачи коллегам.',
  assistant: 'Только «Сегодня», свои задачи и календарь. Заявки, клиенты и акты не видит. Может ставить задачи коллегам.',
};

/**
 * Права проверяются на сервере (middleware `requirePermission`) и
 * дублируются на клиенте только для того, чтобы не показывать лишние кнопки.
 */
export const PERMISSIONS = {
  /** Разделы «Заявки», «Клиенты», «Акты». У сотрудника «только задачи» их нет совсем. */
  'workspace.view': ['admin', 'manager', 'diagnostician', 'master'],
  /** Принять технику и оформить заправку картриджей с новой заявкой. Инженеры принимают технику сами. */
  'intake.create': ['admin', 'manager', 'diagnostician', 'master'],
  /** Завести нового клиента. Править и дополнять карточки клиентов могут только администратор и директор. */
  'clients.create': ['admin', 'manager', 'diagnostician', 'master'],
  'clients.edit': ['admin', 'manager'],
  /** Парк техники организации и добавление её техники: этим занимаются и инженеры на выездах. */
  'clients.fleet': ['admin', 'manager', 'diagnostician', 'master'],
  /** Видеть все заявки, акты и документы. Остальные — только те, где они ведут или вели заявку или у них задача по ней. */
  'orders.viewAll': ['admin', 'manager'],
  /** Двигать любую заявку по этапам. Остальные — только те, где они ответственные. */
  'orders.advanceAny': ['admin', 'manager'],
  /** Назначать ответственного по заявке без перехода этапа. */
  'orders.assign': ['admin', 'manager'],
  'tasks.create': ['admin', 'manager', 'diagnostician', 'master', 'assistant'],
  /** Видеть и закрывать задачи всех сотрудников, видеть чужие просрочки. */
  'tasks.manageAll': ['admin', 'manager'],
  'acts.edit': ['admin', 'manager', 'master', 'diagnostician'],
  'acts.delete': ['admin', 'manager'],
  'dictionaries.edit': ['admin', 'manager'],
  'users.manage': ['admin', 'manager'],
  'settings.edit': ['admin', 'manager'],
  'import.run': ['admin', 'manager'],
  /** Раздел «Отчёты»: помесячные отчёты по клиентам и выгрузки в Excel. Ведущему инженеру открыт целиком. */
  'reports.view': ['admin', 'manager', 'diagnostician'],
  /** Раздел «Аналитика»: деньги и сравнение месяцев. */
  'analytics.view': ['admin', 'manager'],
  /** Подтверждать регистрации заказчиков и управлять их доступом. */
  'customers.manage': ['admin', 'manager'],
  /** Согласовывать заявки на покупку. Создавать заявку и вести закупку может любой сотрудник. */
  'purchases.approve': ['admin', 'manager'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined | null, permission: Permission): boolean {
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
