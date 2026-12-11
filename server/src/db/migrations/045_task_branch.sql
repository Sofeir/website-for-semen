-- Откат: ALTER TABLE tasks DROP COLUMN branch_id;
-- Задача без заявки (например выезд) может относиться к филиалу организации.
ALTER TABLE tasks ADD COLUMN branch_id int REFERENCES client_branches(id) ON DELETE SET NULL;
