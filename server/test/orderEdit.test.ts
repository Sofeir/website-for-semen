import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, intakeLaptop, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('правка заявки и журнал правок', () => {
  it('исполнитель правит заявку, каждое изменение остаётся в журнале', async () => {
    const admin = await loginAs('golenkov');
    const kataev = await loginAs('kataev');
    const { users } = await dict();
    const id = await intakeLaptop(admin, users.kataev);

    const r = await kataev.patch(`/api/orders/${id}`, { faultText: 'Не включается, пищит', department: 'Бухгалтерия', kit: ['С ЗУ', 'Сумка'], comment: '  ' });
    expect(r.status).toBe(200);
    expect(r.body.changed).toBe(3);

    const o = (await kataev.get(`/api/orders/${id}`)).body;
    expect(o.department).toBe('Бухгалтерия');
    expect(o.kit).toEqual(['С ЗУ', 'Сумка']);
    expect(o.changes.map((c: { label: string }) => c.label).sort()).toEqual(['Комплектность', 'Описание неисправности', 'Отдел']);
    const dep = o.changes.find((c: { label: string }) => c.label === 'Отдел');
    expect(dep.oldValue).toBeNull();
    expect(dep.newValue).toBe('Бухгалтерия');
    expect(dep.userName).toBeTruthy();

    // то же значение второй раз: записей не прибавляется
    expect((await kataev.patch(`/api/orders/${id}`, { department: 'Бухгалтерия' })).body.changed).toBe(0);
    expect((await kataev.get(`/api/orders/${id}`)).body.changes).toHaveLength(3);
  });

  it('пароль устройства в журнал не попадает', async () => {
    const admin = await loginAs('golenkov');
    const { users } = await dict();
    const id = await intakeLaptop(admin, users.kataev, '+7 900 000-00-04');
    expect((await admin.patch(`/api/orders/${id}`, { devicePassword: 'Секрет-123' })).status).toBe(200);
    const o = (await admin.get(`/api/orders/${id}`)).body;
    expect(o.devicePassword).toBe('Секрет-123');
    const log = JSON.stringify(o.changes);
    expect(log).not.toContain('Секрет');
    expect(o.changes.find((c: { label: string }) => c.label === 'Пароль устройства').newValue).toBe('изменён');
  });

  it('чужой филиал и чужой сотрудник в заявку не попадают', async () => {
    const admin = await loginAs('golenkov');
    const { users } = await dict();
    const id = await intakeLaptop(admin, users.kataev, '+7 900 000-00-02');
    expect((await admin.patch(`/api/orders/${id}`, { branchId: 999999 })).status).toBe(400);
    expect((await admin.patch(`/api/orders/${id}`, { contactId: 999999 })).status).toBe(400);
  });

  it('согласованное тоже пишется в журнал; журнал не меняется и не удаляется', async () => {
    const admin = await loginAs('golenkov');
    const { users } = await dict();
    const id = await intakeLaptop(admin, users.kataev, '+7 900 000-00-03');
    expect((await admin.put(`/api/orders/${id}/agreed`, { agreedTerm: 'до пятницы', agreedSum: 1500 })).status).toBe(200);
    const o = (await admin.get(`/api/orders/${id}`)).body;
    expect(o.changes.map((c: { label: string }) => c.label)).toEqual(expect.arrayContaining(['Согласовано: срок', 'Согласовано: сумма']));

    await expect(pool.query('UPDATE order_changes SET new_value = $1 WHERE order_id = $2', ['x', id])).rejects.toThrow(/менять нельзя/);
    await expect(pool.query('DELETE FROM order_changes WHERE order_id = $1', [id])).rejects.toThrow(/менять нельзя/);
    // удаление всей заявки (каскад) проходит
    await pool.query('DELETE FROM orders WHERE id = $1', [id]);
    expect((await pool.query('SELECT 1 FROM order_changes WHERE order_id = $1', [id])).rowCount).toBe(0);
  });
});
