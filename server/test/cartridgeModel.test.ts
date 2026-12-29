import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { normalizeCartridgeModel } from '@sd/shared';
import { pool } from '../src/db/pool';
import { dict, inDays, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('модель картриджа', () => {
  it('русская раскладка и пробелы превращаются в заглавные английские', () => {
    expect(normalizeCartridgeModel('са259ф')).toBe('CF259A');
    expect(normalizeCartridgeModel('cf 259 a')).toBe('CF259A');
    expect(normalizeCartridgeModel('tk-1150')).toBe('TK-1150');
  });

  it('приём картриджа и заправка сохраняют модель в нормальном виде, список по организации её показывает', async () => {
    const s = await loginAs('golenkov');
    const { users } = await dict();
    const type = (await pool.query(`SELECT id FROM device_types WHERE name = 'Картридж'`)).rows[0].id as number;
    const intake = (model: string) =>
      s.post('/api/intake', {
        clientKind: 'person',
        newClient: { kind: 'person', name: 'Картриджный Клиент', phone: '+7 900 800-00-01' },
        devices: [{ device: { deviceTypeId: type, modelText: model }, cartridge: true, qty: 2, refillOps: ['reload', 'cleaning'] }],
        responsibleId: users.kataev,
        dueAt: inDays(1),
      });

    expect((await intake('кириллица!')).status).toBe(400);
    const ok = await intake('са 259ф');
    expect(ok.status).toBe(201);
    const clientId = (await pool.query('SELECT client_id FROM orders WHERE id = $1', [ok.body.orderIds[0]])).rows[0].client_id as number;
    const saved = (await pool.query('SELECT model_text FROM devices d JOIN orders o ON o.device_id = d.id WHERE o.id = $1', [ok.body.orderIds[0]])).rows[0];
    expect(saved.model_text).toBe('CF259A');
    const ops = (await pool.query('SELECT ops FROM device_works WHERE order_id = $1', [ok.body.orderIds[0]])).rows[0].ops;
    expect(ops).toEqual(['reload', 'cleaning']);

    // заправка из карточки клиента тоже хранит модель одним видом
    const work = (title: string) => s.post('/api/works', { clientId, kind: 'refill', title, qty: 3, ops: ['refill'] });
    expect((await work('картридж с пробелами')).status).toBe(400);
    expect((await work('tk 1150')).status).toBe(201);

    const list = (await s.get(`/api/clients/${clientId}/cartridge-models`)).body as { model: string; count: number }[];
    expect(list.map((m) => m.model)).toEqual(expect.arrayContaining(['CF259A', 'TK1150']));
    expect(list.find((m) => m.model === 'CF259A')!.count).toBe(2);
  });

  it('Drum Unit — отдельный тип: принимается как картридж, но со своим списком моделей', async () => {
    const s = await loginAs('golenkov');
    const { users } = await dict();
    const type = (await pool.query(`SELECT id FROM device_types WHERE name = 'Drum Unit'`)).rows[0].id as number;
    const made = await s.post('/api/intake', {
      clientKind: 'person',
      newClient: { kind: 'person', name: 'Драмов Пётр', phone: '+7 900 800-00-02' },
      devices: [{ device: { deviceTypeId: type, modelText: 'dr-2335' }, cartridge: true, qty: 1, refillOps: ['cleaning', 'corotron'] }],
      responsibleId: users.kataev,
      dueAt: inDays(1),
    });
    expect(made.status).toBe(201);
    const id = made.body.orderIds[0] as number;
    const order = (await pool.query('SELECT client_id, fault_text, st.code FROM orders o JOIN stages st ON st.id = o.stage_id WHERE o.id = $1', [id])).rows[0];
    expect(order).toMatchObject({ code: 'repair', fault_text: 'Drum Unit: 1 шт.' });
    expect((await pool.query('SELECT ops FROM device_works WHERE order_id = $1', [id])).rows[0].ops).toEqual(['cleaning', 'corotron']);

    const listed = (await s.get('/api/orders?type=cartridge&limit=500')).body as { id: number }[];
    expect(listed.map((o) => o.id)).toContain(id);
    const models = async (query: string) =>
      ((await s.get(`/api/clients/${order.client_id}/cartridge-models${query}`)).body as { model: string }[]).map((m) => m.model);
    expect(await models('?type=Drum%20Unit')).toEqual(['DR-2335']);
    expect(await models('')).toEqual([]);
  });
});
