import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('парк техники и добавление техники организации', () => {
  it('инженеры (ведущий и обычный) добавляют технику и правят парк', async () => {
    const { laptop } = await dict();
    const admin = await loginAs('golenkov');
    const org = await admin.post('/api/clients', { kind: 'legal', name: 'ООО Парк', phone: '+79000000078', inn: '7707083893' });
    expect(org.status).toBe(201);
    for (const login of ['isakov', 'kataev']) {
      const eng = await loginAs(login);
      expect((await eng.post(`/api/clients/${org.body.id}/devices`, { deviceTypeId: laptop, serial: `SN-${login}` })).status).toBe(201);
      expect((await eng.put(`/api/clients/${org.body.id}/fleet`, { rows: [{ department: 'Бухгалтерия', pcCount: 3, mfuCount: 1 }] })).status).toBe(200);
    }
  });
});
