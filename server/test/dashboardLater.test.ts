import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, intakeLaptop, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

describe('главный экран: задачи со сроком позже сегодняшнего дня', () => {
  it('задача этапа со сроком через неделю не пропадает с главного экрана, а попадает в «Дальше по срокам»', async () => {
    const { users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.semen, '+7 900 000-00-81');
    await pool.query(`UPDATE tasks SET due_at = now() + interval '7 days' WHERE order_id = $1 AND status = 'open'`, [id]);
    const taskId = (await pool.query(`SELECT id FROM tasks WHERE order_id = $1 AND status = 'open'`, [id])).rows[0].id as number;
    const dash = (await semen.get('/api/dashboard')).body;
    expect(dash.myTasksToday.map((t: any) => t.id)).not.toContain(taskId);
    expect(dash.myTasksLater.map((t: any) => t.id)).toContain(taskId);
    // чужие задачи в список не попадают
    const kataev = await loginAs('kataev');
    expect((await kataev.get('/api/dashboard')).body.myTasksLater.map((t: any) => t.id)).not.toContain(taskId);
  });
});
