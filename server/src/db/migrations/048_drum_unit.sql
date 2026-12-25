-- Откат: DELETE FROM device_types WHERE name = 'Drum Unit'; (только пока по этому типу нет техники)
-- Отдельный тип техники рядом с «Картриджем». На пустой базе тип добавит seed.
INSERT INTO device_types (name, sort)
SELECT 'Drum Unit', sort + 5 FROM device_types WHERE name = 'Картридж'
ON CONFLICT (name) DO NOTHING;
