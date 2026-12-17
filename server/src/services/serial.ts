import { one, type Db } from '../db/pool';
import { HttpError } from '../lib/http';

/** Серийный номер уникален по всему предприятию. Пустой и прочерк не считаются: их можно повторять. */
export async function assertSerialFree(db: Db, serial: string | null | undefined, exceptDeviceId?: number, field = 'serial') {
  const s = serial?.trim();
  if (!s || /^[-—–\s]*$/.test(s)) return;
  const d = await one<{ id: number; client: string; title: string }>(
    `SELECT d.id, c.name AS client, concat_ws(' ', t.name, coalesce(b.name, d.brand_text), coalesce(m.name, d.model_text)) AS title
       FROM devices d JOIN clients c ON c.id = d.client_id JOIN device_types t ON t.id = d.device_type_id
       LEFT JOIN brands b ON b.id = d.brand_id LEFT JOIN models m ON m.id = d.model_id
      WHERE lower(btrim(d.serial)) = lower($1) AND d.id <> $2 LIMIT 1`,
    [s, exceptDeviceId ?? 0],
    db,
  );
  if (!d) return;
  throw new HttpError(409, `Аппарат с серийным номером ${s} уже числится: ${d.title}, «${d.client}». Выберите его, а не заводите заново.`, {
    code: 'serial_exists',
    deviceId: d.id,
    fields: { [field]: 'Такой серийный номер уже есть' },
  });
}
