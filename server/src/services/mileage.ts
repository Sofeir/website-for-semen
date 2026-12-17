import { one, type Db } from '../db/pool';
import { HttpError } from '../lib/http';

export const PRINTER_TYPE = 'Принтеры/МФУ';

async function isPrinter(db: Db, deviceId: number) {
  return Boolean(await one(`SELECT 1 FROM devices d JOIN device_types t ON t.id = d.device_type_id WHERE d.id = $1 AND t.name = $2`, [deviceId, PRINTER_TYPE], db));
}

/** Пробег принтера не уменьшается: новая запись не меньше прошлой. 0 значит «счётчика нет», после реального пробега его ставить нельзя. */
export async function assertCounterNotLess(db: Db, deviceId: number, counter: number | null | undefined) {
  if (counter == null || !(await isPrinter(db, deviceId))) return;
  const r = await one<{ max: number | null }>('SELECT max(counter) AS max FROM device_works WHERE device_id = $1', [deviceId], db);
  if (r?.max != null && counter < r.max) {
    throw new HttpError(409, `Пробег не может быть меньше прошлого: у этого аппарата уже записано ${r.max} стр.`);
  }
}

/** Заявку по принтеру нельзя вывести в «Готово», пока по ней не записан пробег (0, если счётчика нет). */
export async function assertCounterRecorded(db: Db, orderId: number, deviceId: number) {
  if (!(await isPrinter(db, deviceId))) return;
  if (await one('SELECT 1 FROM device_works WHERE order_id = $1 AND counter IS NOT NULL LIMIT 1', [orderId], db)) return;
  throw new HttpError(409, 'Запишите пробег принтера (0, если счётчика нет): без него в «Готово» заявку не перевести', { need: 'counter' });
}
