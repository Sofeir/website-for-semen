import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, inDays, intakeLaptop, loginAs, resetDb, satisfyStageChecks } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

async function makeOverdue(orderId: number) {
  await pool.query(`UPDATE tasks SET due_at = now() - interval '1 day' WHERE order_id = $1 AND status = 'open'`, [orderId]);
  await pool.query(`UPDATE orders SET stage_due_at = now() - interval '1 day' WHERE id = $1`, [orderId]);
}

const stageOf = async (orderId: number) => (await pool.query(`SELECT stage_id FROM orders WHERE id = $1`, [orderId])).rows[0].stage_id as number;

describe('просроченный этап заявки: переход только с подтверждения директора', () => {
  it('обычный мастер не переводит заявку с просроченного этапа, ответственный-директор переводит', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-71');
    await makeOverdue(id);
    const kataev = await loginAs('kataev');
    const start = await stageOf(id);

    const denied = await kataev.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.kataev, dueAt: inDays(1) });
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatch(/подтверждени/);
    expect(denied.body.need).toBe('overdue');
    expect(await stageOf(id)).toBe(start);
    expect((await pool.query(`SELECT status FROM tasks WHERE order_id = $1 AND stage_id = $2`, [id, start])).rows[0].status).toBe('open');

    // директор двигает без запроса
    const ok = await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.kataev, dueAt: inDays(1) });
    expect(ok.status).toBe(200);
    expect(await stageOf(id)).toBe(stage.approval);
  });

  it('просроченный этап закрывается запросом: запрос уходит только директору, после его закрытия заявка идёт дальше', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-72');
    await makeOverdue(id);
    const kataev = await loginAs('kataev');

    const r = await kataev.post(`/api/orders/${id}/close-request`, { comment: 'Диагностика сделана' });
    expect(r.status).toBe(200);
    const to = (await pool.query(`SELECT user_id FROM notifications WHERE type = 'task_close_request' AND body LIKE '%Диагностика сделана%'`)).rows.map((x) => x.user_id);
    expect(to).toEqual([users.semen]);
    expect(await stageOf(id)).not.toBe(stage.approval);

    // через задачу этапа мастер по-прежнему закрыть не может
    const taskId = (await pool.query(`SELECT id FROM tasks WHERE order_id = $1 AND status = 'open'`, [id])).rows[0].id as number;
    const viaTask = await kataev.post('/api/tasks/close', { ids: [taskId], comment: null });
    expect(viaTask.status).toBe(403);

    const ok = await semen.post('/api/tasks/close', { ids: [taskId], comment: null });
    expect(ok.status).toBe(200);
    expect(await stageOf(id)).toBe(stage.approval);
  });

  it('не просроченный этап мастер переводит сам, запрос на подтверждение для него не нужен', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-73');
    const kataev = await loginAs('kataev');
    expect((await kataev.post(`/api/orders/${id}/close-request`, {})).status).toBe(400);
    const ok = await kataev.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.kataev, dueAt: inDays(1) });
    expect(ok.status).toBe(200);
  });

  it('на следующих этапах правило то же: просроченный ремонт мастер сам не закрывает', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-74');
    await satisfyStageChecks(id);
    for (const code of ['approval', 'repair']) {
      expect((await semen.post(`/api/orders/${id}/advance`, { toStageId: stage[code], responsibleId: users.kataev, dueAt: inDays(1) })).status).toBe(200);
    }
    await makeOverdue(id);
    const kataev = await loginAs('kataev');
    const denied = await kataev.post(`/api/orders/${id}/advance`, { toStageId: stage.ready, responsibleId: users.kataev, dueAt: inDays(1) });
    expect(denied.status).toBe(403);
    expect(await stageOf(id)).toBe(stage.repair);
  });

  it('возврат на этап назад тоже не обход: у просроченного этапа мастер вернуть заявку сам не может, директор может', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-75');
    await satisfyStageChecks(id);
    expect((await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.kataev, dueAt: inDays(1) })).status).toBe(200);
    await makeOverdue(id);
    const kataev = await loginAs('kataev');
    const denied = await kataev.post(`/api/orders/${id}/stepback`, { responsibleId: users.kataev, dueAt: inDays(1), comment: 'Вернуть на диагностику' });
    expect(denied.status).toBe(403);
    expect(denied.body.need).toBe('overdue');
    expect(await stageOf(id)).toBe(stage.approval);
    const ok = await semen.post(`/api/orders/${id}/stepback`, { responsibleId: users.kataev, dueAt: inDays(1), comment: 'Вернуть на диагностику' });
    expect(ok.status).toBe(200);
    expect(await stageOf(id)).not.toBe(stage.approval);
  });
});
