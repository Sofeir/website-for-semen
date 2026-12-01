import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, intakeLaptop, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('главный экран: один список всех моих открытых задач', () => {
  it('и задача на сегодня, и задача со сроком через неделю в одном списке; чужих задач нет', async () => {
    const { users } = await dict();
    const semen = await loginAs('semen');
    const idToday = await intakeLaptop(semen, users.semen, '+7 900 000-00-81');
    const idWeek = await intakeLaptop(semen, users.semen, '+7 900 000-00-82');
    await pool.query(`UPDATE tasks SET due_at = now() + interval '2 hours' WHERE order_id = $1 AND status = 'open'`, [idToday]);
    await pool.query(`UPDATE tasks SET due_at = now() + interval '7 days' WHERE order_id = $1 AND status = 'open'`, [idWeek]);
    const taskOf = async (orderId: number) => (await pool.query(`SELECT id FROM tasks WHERE order_id = $1 AND status = 'open'`, [orderId])).rows[0].id as number;
    const [tToday, tWeek] = [await taskOf(idToday), await taskOf(idWeek)];

    const dash = (await semen.get('/api/dashboard')).body;
    const ids: number[] = dash.myTasks.map((t: any) => t.id);
    expect(ids).toContain(tToday);
    expect(ids).toContain(tWeek);
    expect(ids.indexOf(tToday)).toBeLessThan(ids.indexOf(tWeek));
    expect(dash.counts.mine).toBeGreaterThanOrEqual(2);

    const kataev = await loginAs('kataev');
    const other: number[] = (await kataev.get('/api/dashboard')).body.myTasks.map((t: any) => t.id);
    expect(other).not.toContain(tWeek);
  });
});
