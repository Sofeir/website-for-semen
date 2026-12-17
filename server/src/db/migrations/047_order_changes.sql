-- Откат: DROP TABLE order_changes; DROP FUNCTION order_changes_readonly();
-- Журнал правок заявки: что поменяли, кто и когда. Только добавляется, править и удалять нельзя (триггер ниже).
CREATE TABLE order_changes (
  id         serial PRIMARY KEY,
  order_id   int NOT NULL REFERENCES orders ON DELETE CASCADE,
  user_id    int REFERENCES users ON DELETE SET NULL,
  field      text NOT NULL,
  label      text NOT NULL,
  old_value  text,
  new_value  text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_changes_order ON order_changes (order_id, id);

-- Прямой UPDATE/DELETE запрещён. Каскад (удаление всей заявки, очистка тестовых данных) идёт из триггера внешнего ключа, глубина больше 1.
CREATE FUNCTION order_changes_readonly() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Журнал правок заявки менять нельзя';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER order_changes_no_update BEFORE UPDATE ON order_changes FOR EACH ROW EXECUTE FUNCTION order_changes_readonly();
CREATE TRIGGER order_changes_no_delete BEFORE DELETE ON order_changes FOR EACH ROW EXECUTE FUNCTION order_changes_readonly();
