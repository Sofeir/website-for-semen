import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db/pool';
import { dict, inDays, intakeLaptop, loginAs, resetDb } from './helpers';

beforeAll(resetDb);
afterAll(() => pool.end());

const agreedOf = async (orderId: number) =>
  (await pool.query(`SELECT agreed_term, agreed_sum, agreed_purchase, agreed_note, estimated_cost, stage_id FROM orders WHERE id = $1`, [orderId])).rows[0];

describe('согласование → ремонт: согласованное вносится прямо при передаче', () => {
  it('сумма и срок из окна передачи записываются в заявку, отдельно вписывать не нужно', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-81');
    expect((await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.semen, dueAt: inDays(1) })).status).toBe(200);

    const r = await semen.post(`/api/orders/${id}/advance`, {
      toStageId: stage.repair,
      responsibleId: users.kataev,
      dueAt: inDays(3),
      agreedTerm: 'до 15.12.2026',
      agreedSum: 12600,
      agreedPurchase: 8000,
      agreedNote: 'Озвучил 12600, клиент согласен',
    });
    expect(r.status).toBe(200);
    const o = await agreedOf(id);
    expect(o.stage_id).toBe(stage.repair);
    expect(o.agreed_term).toBe('до 15.12.2026');
    expect(Number(o.agreed_sum)).toBe(12600);
    expect(Number(o.agreed_purchase)).toBe(8000);
    expect(o.agreed_note).toBe('Озвучил 12600, клиент согласен');
    // примерная стоимость заявки тоже берётся из согласованной суммы
    expect(Number(o.estimated_cost)).toBe(12600);
  });

  it('если срок и сумма уже записаны в заявке, окно можно отправить без них и записанное не стирается', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-82');
    expect((await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.semen, dueAt: inDays(1) })).status).toBe(200);
    expect((await semen.put(`/api/orders/${id}/agreed`, { agreedTerm: '3 рабочих дня', agreedSum: 5000, agreedNote: 'позвонил' })).status).toBe(200);

    const r = await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.repair, responsibleId: users.kataev, dueAt: inDays(3) });
    expect(r.status).toBe(200);
    const o = await agreedOf(id);
    expect(o.agreed_term).toBe('3 рабочих дня');
    expect(Number(o.agreed_sum)).toBe(5000);
    expect(o.agreed_note).toBe('позвонил');
  });

  it('без суммы и срока по-прежнему 409 с need: agreed, и заявка остаётся на согласовании', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-83');
    expect((await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.semen, dueAt: inDays(1) })).status).toBe(200);

    const r = await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.repair, responsibleId: users.kataev, dueAt: inDays(3) });
    expect(r.status).toBe(409);
    expect(r.body.need).toBe('agreed');
    expect((await agreedOf(id)).stage_id).toBe(stage.approval);
  });

  it('отказ без ремонта не требует и не пишет согласованное', async () => {
    const { stage, users } = await dict();
    const semen = await loginAs('semen');
    const id = await intakeLaptop(semen, users.kataev, '+7 900 000-00-84');
    expect((await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.approval, responsibleId: users.semen, dueAt: inDays(1) })).status).toBe(200);
    const r = await semen.post(`/api/orders/${id}/advance`, { toStageId: stage.ready, responsibleId: users.semen, dueAt: inDays(1), declined: true, agreedSum: 999 });
    expect(r.status).toBe(200);
    expect((await agreedOf(id)).agreed_sum).toBeNull();
  });
});
