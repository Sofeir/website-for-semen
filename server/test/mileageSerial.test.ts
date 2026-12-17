import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, inDays, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

const intake = async (s: Awaited<ReturnType<typeof loginAs>>, name: string, phone: string, device: object, extra: object = {}) => {
  const { users } = await dict();
  return s.post('/api/intake', {
    clientKind: 'person',
    newClient: { kind: 'person', name, phone },
    devices: [{ device, faultText: 'Не печатает', ...extra }],
    responsibleId: users.kataev,
    dueAt: inDays(1),
  });
};

describe('пробег принтера обязателен', () => {
  it('без пробега приём принтера не проходит, 0 проходит, меньше прошлого нельзя', async () => {
    const s = await loginAs('golenkov');
    const printer = (await pool.query(`SELECT id FROM device_types WHERE name = 'Принтеры/МФУ'`)).rows[0].id as number;
    const dev = { deviceTypeId: printer, brandText: 'HP', modelText: 'P1102', serial: 'MS-PR-1' };

    const no = await intake(s, 'Пробег Один', '+7 900 700-00-01', dev);
    expect(no.status).toBe(400);

    const zero = await intake(s, 'Пробег Один', '+7 900 700-00-01', dev, { counter: 0 });
    expect(zero.status).toBe(201);
    const order = zero.body.orderIds[0];
    expect((await s.get(`/api/orders/${order}`)).body.intakeCounter).toBe(0);

    // реальный пробег записали, дальше 0 и меньшее значение нельзя
    const deviceId = (await pool.query('SELECT device_id FROM orders WHERE id = $1', [order])).rows[0].device_id;
    expect((await s.post('/api/works', { deviceId, kind: 'service', title: 'Показания счётчика', counter: 5000 })).status).toBe(201);
    expect((await s.post('/api/works', { deviceId, kind: 'service', title: 'Показания счётчика', counter: 4999 })).status).toBe(409);
    expect((await s.post('/api/works', { deviceId, kind: 'service', title: 'Показания счётчика', counter: 0 })).status).toBe(409);
    expect((await s.post('/api/works', { deviceId, kind: 'service', title: 'Показания счётчика', counter: 5000 })).status).toBe(201);
  });

  it('заявку принтера без пробега нельзя вывести в «Готово»', async () => {
    const s = await loginAs('golenkov');
    const printer = (await pool.query(`SELECT id FROM device_types WHERE name = 'Принтеры/МФУ'`)).rows[0].id as number;
    const r = await intake(s, 'Пробег Два', '+7 900 700-00-02', { deviceTypeId: printer, brandText: 'HP', modelText: 'P1102', serial: 'MS-PR-2' }, { counter: 10 });
    const id = r.body.orderIds[0];
    await pool.query('DELETE FROM device_works WHERE order_id = $1', [id]);
    const { users } = await dict();
    // доводим до ремонта и готовности как в обычной заявке
    const stages = (await pool.query(`SELECT id, code FROM stages WHERE is_active ORDER BY sort`)).rows;
    const go = async (code: string, extra: object = {}) =>
      s.post(`/api/orders/${id}/advance`, { toStageId: stages.find((x: any) => x.code === code).id, responsibleId: users.golenkov, ...extra });
    expect((await go('approval')).status).toBe(200);
    await pool.query(`UPDATE orders SET agreed_term = '3 дня', agreed_sum = 1000 WHERE id = $1`, [id]);
    expect((await go('repair')).status).toBe(200);
    await pool.query(
      `INSERT INTO device_works (client_id, device_id, order_id, kind, title, qty) SELECT client_id, device_id, id, 'repair', 'Замена', 1 FROM orders WHERE id = $1`,
      [id],
    );
    const blocked = await go('ready');
    expect(blocked.status).toBe(409);
    expect(blocked.body.need).toBe('counter');
    await pool.query(
      `INSERT INTO device_works (client_id, device_id, order_id, kind, title, qty, counter) SELECT client_id, device_id, id, 'service', 'Пробег', 1, 0 FROM orders WHERE id = $1`,
      [id],
    );
    expect((await go('ready')).status).toBe(200);
  });
});

describe('серийный номер уникален по предприятию', () => {
  it('второй раз завести нельзя, пустой и прочерк повторяются, дубль объединяется', async () => {
    const s = await loginAs('golenkov');
    const { laptop } = await dict();
    const a = await intake(s, 'Серийник А', '+7 900 700-00-03', { deviceTypeId: laptop, brandText: 'Acer', modelText: 'A5', serial: 'SER-100' });
    expect(a.status).toBe(201);
    const dup = await intake(s, 'Серийник Б', '+7 900 700-00-04', { deviceTypeId: laptop, brandText: 'Acer', modelText: 'A5', serial: ' ser-100 ' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('serial_exists');
    expect((await intake(s, 'Серийник В', '+7 900 700-00-05', { deviceTypeId: laptop, modelText: 'X', serial: '-' })).status).toBe(201);
    expect((await intake(s, 'Серийник Г', '+7 900 700-00-06', { deviceTypeId: laptop, modelText: 'X', serial: '-' })).status).toBe(201);
  });

  it('объединение дублей переносит заявки на основную запись', async () => {
    const s = await loginAs('golenkov');
    const { laptop } = await dict();
    const org = (await s.post('/api/clients', { kind: 'legal', name: 'Слияние', phone: '+79000000303', inn: '7707083893' })).body.id;
    const d1 = (await s.post(`/api/clients/${org}/devices`, { deviceTypeId: laptop, modelText: 'Основная' })).body.id;
    const d2 = (await s.post(`/api/clients/${org}/devices`, { deviceTypeId: laptop, modelText: 'Дубль', serial: 'MERGE-1' })).body.id;
    expect((await s.post(`/api/devices/${d2}/merge`, { intoId: d2 })).status).toBe(400);
    expect((await s.post(`/api/devices/${d2}/merge`, { intoId: d1 })).status).toBe(200);
    expect((await pool.query('SELECT 1 FROM devices WHERE id = $1', [d2])).rowCount).toBe(0);
    expect((await pool.query('SELECT serial FROM devices WHERE id = $1', [d1])).rows[0].serial).toBe('MERGE-1');
  });
});
