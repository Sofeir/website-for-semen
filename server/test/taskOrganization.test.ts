import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, inDays, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('задача привязывается к организации', () => {
  it('при создании, при правке, и список фильтруется по организации', async () => {
    const { users } = await dict();
    const semen = await loginAs('semen');
    const a = (await semen.post('/api/clients', { kind: 'legal', name: 'ООО Тим', inn: '7701234567', phone: '+7 900 000-11-11' })).body.id;
    const b = (await semen.post('/api/clients', { kind: 'legal', name: 'ООО Вебснап', inn: '7707654321', phone: '+7 900 000-22-22' })).body.id;
    const body = { title: 'Заменить жёсткий диск', assigneeIds: [users.kataev], startAt: new Date().toISOString(), dueAt: inDays(2) };
    const t = (await semen.post('/api/tasks', { ...body, clientId: a })).body.id;
    const free = (await semen.post('/api/tasks', body)).body.id;

    const ids = async (c: number) => (await semen.get(`/api/tasks?scope=all&client=${c}`)).body.map((x: { id: number }) => x.id);
    expect(await ids(a)).toEqual([t]);

    // задачу без организации можно привязать позже, а привязанную — перенести
    expect((await semen.put(`/api/tasks/${free}`, { ...body, clientId: b })).status).toBe(200);
    expect((await semen.put(`/api/tasks/${t}`, { ...body, clientId: b })).status).toBe(200);
    expect((await ids(b)).sort()).toEqual([t, free].sort());
    expect(await ids(a)).toEqual([]);

    // запрос без clientId (старый клиент) привязку не стирает
    expect((await semen.put(`/api/tasks/${t}`, body)).status).toBe(200);
    expect((await ids(b)).length).toBe(2);
  });
});
