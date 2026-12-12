import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, inDays, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

const mkOrg = (s: any, name: string, inn: string, extra: object = {}) =>
  s.post('/api/clients', { kind: 'legal', name, phone: '+79000000100', inn, ...extra });

async function intake(s: any, clientId: number, responsibleId: number, extra: object = {}) {
  const { laptop } = await dict();
  return s.post('/api/intake', {
    clientKind: 'legal',
    clientId,
    devices: [{ device: { deviceTypeId: laptop, serial: `SN-${Math.random()}` }, faultText: 'x' }],
    responsibleId,
    dueAt: inDays(1),
    ...extra,
  });
}

describe('филиалы контрагента', () => {
  it('добавить, изменить, удалить; заявка с филиалом: название, поиск, фильтр', async () => {
    const { users } = await dict();
    const admin = await loginAs('golenkov');
    const org = (await mkOrg(admin, 'Логист Авто', '7707083893')).body.id;
    const other = (await mkOrg(admin, 'Другие', '7810000007')).body.id;

    const add = await admin.post(`/api/clients/${org}/branches`, { name: 'Тюмень', address: 'ул. Мира 1', contactPerson: 'Иван', phone: '+79001112233' });
    expect(add.status).toBe(201);
    expect((await admin.post(`/api/clients/${org}/branches`, { name: 'тюмень' })).status).toBe(409);
    const foreign = (await admin.post(`/api/clients/${other}/branches`, { name: 'Тобольск-юг' })).body.id;

    // чужой филиал в заявку не попадает
    expect((await intake(admin, org, users.isakov, { branchId: foreign })).status).toBe(400);
    const ok = await intake(admin, org, users.isakov, { branchId: add.body.id });
    expect(ok.status).toBe(201);
    const plain = await intake(admin, org, users.isakov);
    expect(plain.status).toBe(201);

    const list = (await admin.get(`/api/orders?client=${org}`)).body;
    expect(list.map((o: any) => o.clientName).sort()).toEqual(['Логист Авто', 'Логист Авто, Тюмень']);
    expect((await admin.get(`/api/orders?branch=${add.body.id}`)).body).toHaveLength(1);
    expect((await admin.get('/api/orders?q=тюмень')).body).toHaveLength(1);

    // изменение названия видно в заявках; удаление филиала не удаляет заявку
    expect((await admin.put(`/api/branches/${add.body.id}`, { name: 'Тюмень-2' })).status).toBe(200);
    expect((await admin.get(`/api/orders?branch=${add.body.id}`)).body[0].clientName).toBe('Логист Авто, Тюмень-2');
    expect((await admin.del(`/api/branches/${add.body.id}`)).status).toBe(200);
    expect((await admin.get(`/api/orders?client=${org}`)).body.map((o: any) => o.clientName)).toEqual(['Логист Авто', 'Логист Авто']);

    // инженер (и ведущий инженер) ведёт филиалы сам: добавляет, правит, удаляет
    const eng = await loginAs('kataev');
    expect((await eng.get(`/api/clients/${org}/branches`)).status).toBe(200);
    const mine = await eng.post(`/api/clients/${org}/branches`, { name: 'Тобольск-юг' });
    expect(mine.status).toBe(201);
    expect((await eng.put(`/api/branches/${mine.body.id}`, { name: 'Тобольск-север' })).status).toBe(200);
    expect((await eng.del(`/api/branches/${mine.body.id}`)).status).toBe(200);
    const lead = await loginAs('isakov');
    expect((await lead.post(`/api/clients/${org}/branches`, { name: 'Курган' })).status).toBe(201);
    // слить дубль в филиал по-прежнему может только руководитель
    expect((await eng.post(`/api/clients/${other}/make-branch`, { targetId: org })).status).toBe(403);
  });

  it('«сделать филиалом»: предпросмотр ничего не меняет, применение переносит заявки с филиалом', async () => {
    const { users } = await dict();
    const admin = await loginAs('golenkov');
    const main = (await mkOrg(admin, 'Логист Транс', '5003052974')).body.id;
    const dup = (await mkOrg(admin, 'Логист Транс Челябинск', '7743013902', { address: 'Челябинск, Ленина 5', contactPerson: 'Пётр' })).body.id;
    expect((await intake(admin, dup, users.isakov)).status).toBe(201);

    const prev = await admin.post(`/api/clients/${dup}/make-branch`, { targetId: main });
    expect(prev.status).toBe(200);
    expect(prev.body.branchName).toBe('Челябинск');
    expect(prev.body.moves.orders).toBe(1);
    expect((await admin.get(`/api/orders?client=${main}`)).body).toHaveLength(0);

    const done = await admin.post(`/api/clients/${dup}/make-branch`, { targetId: main, apply: true });
    expect(done.status).toBe(200);
    const orders = (await admin.get(`/api/orders?client=${main}`)).body;
    expect(orders.map((o: any) => o.clientName)).toEqual(['Логист Транс, Челябинск']);
    const br = (await admin.get(`/api/clients/${main}/branches`)).body;
    expect(br).toMatchObject([{ name: 'Челябинск', address: 'Челябинск, Ленина 5', contactPerson: 'Пётр', ordersCount: 1 }]);

    // повторно то же имя нельзя; инженеру нельзя
    const dup2 = (await mkOrg(admin, 'Логист Транс Челябинск', '7814000005')).body.id;
    expect((await admin.post(`/api/clients/${dup2}/make-branch`, { targetId: main, apply: true })).status).toBe(409);
    const eng = await loginAs('kataev');
    expect((await eng.post(`/api/clients/${dup2}/make-branch`, { targetId: main })).status).toBe(403);
  });

  it('задача на филиал: название, чужой филиал нельзя; поиск клиентов отдаёт филиалы', async () => {
    const { users } = await dict();
    const admin = await loginAs('golenkov');
    const org = (await mkOrg(admin, 'Ресурс', '7707083894')).body.id;
    const other = (await mkOrg(admin, 'Иная', '7810000008')).body.id;
    const br = (await admin.post(`/api/clients/${org}/branches`, { name: 'Салехард-юг' })).body.id;
    const foreign = (await admin.post(`/api/clients/${other}/branches`, { name: 'Пермь' })).body.id;
    const base = { title: 'Проверить сеть', assigneeId: users.isakov, startAt: new Date().toISOString(), dueAt: inDays(1) };

    expect((await admin.post('/api/tasks', { ...base, clientId: org, branchId: foreign })).status).toBe(400);
    const t = await admin.post('/api/tasks', { ...base, clientId: org, branchId: br });
    expect(t.status).toBe(201);
    const got = (await admin.get(`/api/tasks/${t.body.id}`)).body;
    expect(got.clientName).toBe('Ресурс, Салехард-юг');
    expect(got.branchId).toBe(br);

    // поиск по названию филиала находит организацию и отдаёт её филиалы
    const found = (await admin.get('/api/clients?q=салехард-юг')).body.items;
    expect(found.map((c: any) => c.id)).toEqual([org]);
    expect(found[0].branches).toEqual([{ id: br, name: 'Салехард-юг' }]);
  });
});
