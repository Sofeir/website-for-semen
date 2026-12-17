import request from 'supertest';
import { createApp } from '../src/app';
import { pool, tx } from '../src/db/pool';
import { migrate } from '../src/db/migrate';
import { createUsers, seedReference } from '../src/db/seed';
import { _resetAllForTests } from '../src/auth/rateLimit';
import { config } from '../src/config';
import { DEFAULT_WORK, setSetting } from '../src/services/settings';

export const PASSWORD = 'test-password-123';
export const app = createApp();

/** Чистая тестовая база: схема, справочники, пять сотрудников. */
export async function resetDb() {
  if (!/test/.test(config.databaseUrl)) throw new Error('Тесты запускаются только на базе с «test» в имени');
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await migrate(false);
  await tx((db) => seedReference(db));
  await createUsers(PASSWORD);
  // Конец рабочего дня в тестах 23:59: иначе при запуске вечером срок «через час» упирается в 19:00 и задача сразу просрочена
  await setSetting('work', { ...DEFAULT_WORK, workEnd: '23:59' });
  _resetAllForTests();
}

export interface Session {
  get: (url: string) => request.Test;
  post: (url: string, body?: object) => request.Test;
  put: (url: string, body?: object) => request.Test;
  patch: (url: string, body?: object) => request.Test;
  del: (url: string) => request.Test;
  /** Загрузка одного файла (multipart) с дополнительными полями формы. */
  upload: (url: string, file: { name: string; type: string; data: Buffer }, fields?: Record<string, string>) => request.Test;
  user: { id: number; role: string };
}

/** Вход под сотрудником. Запросы идут с cookie сессии и CSRF-токеном. */
export async function loginAs(login: string): Promise<Session> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ login, password: PASSWORD, remember: false });
  if (res.status !== 200) throw new Error(`Не вошли как ${login}: ${res.status} ${JSON.stringify(res.body)}`);
  const csrf = res.body.csrfToken as string;
  return {
    get: (url) => agent.get(url),
    post: (url, body = {}) => agent.post(url).set('X-CSRF-Token', csrf).send(body),
    put: (url, body = {}) => agent.put(url).set('X-CSRF-Token', csrf).send(body),
    patch: (url, body = {}) => agent.patch(url).set('X-CSRF-Token', csrf).send(body),
    del: (url) => agent.delete(url).set('X-CSRF-Token', csrf),
    upload: (url, file, fields = {}) => {
      let r = agent.post(url).set('X-CSRF-Token', csrf);
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r.attach('files', file.data, { filename: file.name, contentType: file.type });
    },
    user: res.body.user,
  };
}

export async function dict() {
  const r = await pool.query(`SELECT id, code FROM stages ORDER BY sort`);
  const stage = Object.fromEntries(r.rows.map((s) => [s.code, s.id as number]));
  const laptop = (await pool.query(`SELECT id FROM device_types WHERE name = 'Ноутбук'`)).rows[0].id as number;
  const users = Object.fromEntries((await pool.query('SELECT id, login FROM users')).rows.map((u) => [u.login, u.id as number]));
  return { stage, laptop, users };
}

export const inDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  d.setHours(18, 0, 0, 0);
  return d.toISOString();
};

/** Условия закрытия этапов: согласованы срок и сумма, записана работа. Без них заявку не провести через согласование и ремонт. */
export async function satisfyStageChecks(orderId: number) {
  await pool.query(`UPDATE orders SET agreed_term = '3 дня', agreed_sum = 1000 WHERE id = $1`, [orderId]);
  await pool.query(
    `INSERT INTO device_works (client_id, device_id, order_id, kind, title, qty)
     SELECT client_id, device_id, id, 'repair', 'Замена детали', 1 FROM orders WHERE id = $1`,
    [orderId],
  );
}

let serialSeq = 0;

/** Приём одного ноутбука от нового физлица. Возвращает id заявки. Серийник у каждого свой: на предприятии он уникален. */
export async function intakeLaptop(s: Session, responsibleId: number, phone = '+7 900 000-00-01') {
  const { laptop } = await dict();
  const res = await s.post('/api/intake', {
    clientKind: 'person',
    newClient: { kind: 'person', name: 'Тестовый Клиент', phone },
    devices: [
      {
        device: { deviceTypeId: laptop, brandText: 'Acer', modelText: 'Aspire 5', serial: `SN${++serialSeq}` },
        faultText: 'Не включается',
        appearance: ['Царапины'],
        kit: ['С ЗУ'],
      },
    ],
    responsibleId,
    dueAt: inDays(1),
  });
  if (res.status !== 201) throw new Error(`Приём не прошёл: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.orderIds[0] as number;
}
