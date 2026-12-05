-- Categories: "hobbies" is retired into "other", as subscriptions and fees were in 0006.
-- Only totals are stored here, so its amounts are added to "other" where a month (or a
-- budget) already has some. The Python scripts read "hobbies" in old files as "other".

UPDATE entries SET category = 'other' WHERE category = 'hobbies';
UPDATE recurring SET category = 'other' WHERE category = 'hobbies';

INSERT INTO entry_breakdown (entry_id, month, category, cents)
  SELECT entry_id, month, 'other', cents FROM entry_breakdown WHERE category = 'hobbies'
  ON CONFLICT (entry_id, month, category) DO UPDATE SET cents = cents + excluded.cents;
DELETE FROM entry_breakdown WHERE category = 'hobbies';

INSERT INTO spending_totals (batch_id, month, category, cents)
  SELECT batch_id, month, 'other', cents FROM spending_totals WHERE category = 'hobbies'
  ON CONFLICT (batch_id, month, category) DO UPDATE SET cents = cents + excluded.cents;
DELETE FROM spending_totals WHERE category = 'hobbies';

INSERT INTO budgets (household_id, category, cents, updated_by, updated_at)
  SELECT household_id, 'other', cents, updated_by, updated_at FROM budgets WHERE category = 'hobbies'
  ON CONFLICT (household_id, category) DO UPDATE SET cents = cents + excluded.cents;
DELETE FROM budgets WHERE category = 'hobbies';
