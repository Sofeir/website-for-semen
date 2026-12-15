import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('паспорт техники: тип, марка, модель', () => {
  it('правятся, совпавшие со справочником привязываются, нетронутые не меняются', async () => {
    const { laptop } = await dict();
    const s = await loginAs('golenkov');
    const org = (await s.post('/api/clients', { kind: 'legal', name: 'Паспорт', phone: '+79000000101', inn: '7707083893' })).body.id;
    const printer = (await pool.query(`SELECT id FROM device_types WHERE name = 'Принтеры/МФУ'`)).rows[0].id;
    const id = (await s.post(`/api/clients/${org}/devices`, { deviceTypeId: laptop, modelText: 'Старая 1' })).body.id;
    const get = async () => (await pool.query(`SELECT d.device_type_id t, d.brand_id bi, d.brand_text bt, d.model_id mi, d.model_text mt FROM devices d WHERE id = $1`, [id])).rows[0];
    const body = { inventoryNo: null, location: null, serial: null };

    // без новых полей модель остаётся
    expect((await s.put(`/api/devices/${id}`, body)).status).toBe(200);
    expect(await get()).toMatchObject({ t: laptop, mt: 'Старая 1' });

    // другой тип и новая марка/модель текстом
    expect((await s.put(`/api/devices/${id}`, { ...body, deviceTypeId: printer, brand: 'Самодел', model: 'Х-1' })).status).toBe(200);
    expect(await get()).toMatchObject({ t: printer, bi: null, bt: 'Самодел', mi: null, mt: 'Х-1' });

    // марка из справочника, регистр не важен: берётся ссылка
    const hp = (await pool.query(`SELECT id FROM brands WHERE name = 'HP' AND device_type_id = $1`, [printer])).rows[0];
    expect((await s.put(`/api/devices/${id}`, { ...body, brand: 'hp', model: 'Что-то' })).status).toBe(200);
    expect(await get()).toMatchObject({ bi: hp.id, bt: null, mi: null, mt: 'Что-то' });

    // смена типа без марки: ссылка на марку принтеров к ноутбуку не относится, пересчитывается
    expect((await s.put(`/api/devices/${id}`, { ...body, deviceTypeId: laptop })).status).toBe(200);
    expect((await get()).t).toBe(laptop);

    expect((await s.put(`/api/devices/${id}`, { ...body, deviceTypeId: 999999 })).status).toBe(400);
  });

  it('правленая техника поднимается в списке клиента на первое место', async () => {
    const { laptop } = await dict();
    const s = await loginAs('golenkov');
    const org = (await s.post('/api/clients', { kind: 'legal', name: 'Порядок', phone: '+79000000102', inn: '7810000007' })).body.id;
    // одна вставка: у всех строк одинаковое created_at, как при приёме нескольких устройств сразу
    const ids = (await pool.query(`INSERT INTO devices (client_id, device_type_id, model_text) SELECT $1, $2, 'М' || g FROM generate_series(1, 4) g RETURNING id`, [org, laptop])).rows.map((r) => r.id);
    const order = async () => (await s.get(`/api/clients/${org}`)).body.devices.map((d: any) => d.id);
    const before = await order();
    expect(before).toEqual([...ids].sort((a, b) => b - a));
    for (const id of [ids[1], ids[3], ids[1]]) {
      expect((await s.put(`/api/devices/${id}`, { inventoryNo: `ПК-${id}-${Math.random()}`, location: 'Каб. 1', serial: null })).status).toBe(200);
      expect((await order())[0]).toBe(id);
    }
    // без правок остальные сохраняют порядок
    expect((await order()).slice(1)).toEqual([ids[3], ids[2], ids[0]]);
  });
});
