-- Откат: ALTER TABLE devices DROP COLUMN updated_at;
-- Когда последний раз правили паспорт техники: свежеправленная идёт в списке клиента первой.
ALTER TABLE devices ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
-- Старая техника сохраняет прежний порядок: правок до этой миграции мы не знаем.
UPDATE devices SET updated_at = created_at;
