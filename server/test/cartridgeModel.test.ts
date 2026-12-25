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
        devices: [{ device: { deviceTypeId: type, modelText: model }, cartridge: true, qty: 2, refillOps: ['reload', 'cleaning', 'drum_unit'] }],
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
    expect(ops).toEqual(['reload', 'cleaning', 'drum_unit']);

    // заправка из карточки клиента тоже хранит модель одним видом
    const work = (title: string) => s.post('/api/works', { clientId, kind: 'refill', title, qty: 3, ops: ['refill'] });
    expect((await work('картридж с пробелами')).status).toBe(400);
    expect((await work('tk 1150')).status).toBe(201);

    const list = (await s.get(`/api/clients/${clientId}/cartridge-models`)).body as { model: string; count: number }[];
    expect(list.map((m) => m.model)).toEqual(expect.arrayContaining(['CF259A', 'TK1150']));
    expect(list.find((m) => m.model === 'CF259A')!.count).toBe(2);
  });
});
