-- Way back after 1_cutover.sql: writes everything from the new structure into
-- contracts and rates and unlocks them. Then put the previous version live in Vercel.
-- Run by hand, one transaction. Lists what the old structure cannot hold: it has no
-- "unknown", so entries with a missing price, payment or gas factor stay out.
BEGIN;
LOCK TABLE public.meters, public.supply_contracts, public.contract_prices, public.billing_years, public.year_payments, public.year_gas_factors IN EXCLUSIVE MODE;
DROP TRIGGER refuse_old_model ON public.contracts;
DROP TRIGGER refuse_old_model ON public.rates;
DROP TRIGGER refuse_old_model ON public.condition_revisions;
DROP FUNCTION public.refuse_old_model();
-- The new app, also in tabs left open, refuses changes from here on instead of losing them.
REVOKE EXECUTE ON FUNCTION public.create_meter(uuid, jsonb), public.change_year_value(uuid, jsonb),
  public.save_billing_year(uuid, jsonb, jsonb), public.start_billing_year(uuid, jsonb) FROM authenticated;
ALTER FUNCTION public.refill_split_model_retired() RENAME TO refill_split_model;

-- One entry per day on which anything changes. The same rule as yearConditions() in
-- src/lib/split-model.ts.
CREATE TEMP TABLE conditions ON COMMIT DROP AS
  WITH days AS (
    SELECT id AS year_id, starts_on AS day FROM public.billing_years
    UNION SELECT year_id, valid_from FROM public.year_payments
    UNION SELECT year_id, valid_from FROM public.year_gas_factors
    UNION SELECT y.id, d.day FROM public.billing_years y JOIN public.supply_contracts c ON c.meter_id = y.meter_id
      CROSS JOIN LATERAL (SELECT c.starts_on AS day UNION SELECT c.ends_before UNION SELECT p.valid_from FROM public.contract_prices p WHERE p.contract_id = c.id) d
      -- Later than the end only counts for the newest year, as in refill_split_model().
      WHERE d.day > y.starts_on AND (d.day < y.ends_before OR NOT EXISTS (
        SELECT 1 FROM public.billing_years later WHERE later.meter_id = y.meter_id AND later.starts_on > y.starts_on))
  )
  SELECT d.year_id, d.day, price.grundpreis, price.arbeitspreis,
    (SELECT p.abschlag FROM public.year_payments p WHERE p.year_id = d.year_id AND p.valid_from <= d.day ORDER BY p.valid_from DESC LIMIT 1) AS abschlag,
    CASE WHEN m.type = 'gas' THEN (SELECT f.umrechnungsfaktor FROM public.year_gas_factors f WHERE f.year_id = d.year_id AND f.valid_from <= d.day ORDER BY f.valid_from DESC LIMIT 1)
      ELSE 1 END AS umrechnungsfaktor
  FROM days d JOIN public.billing_years y ON y.id = d.year_id JOIN public.meters m ON m.id = y.meter_id
  LEFT JOIN LATERAL (
    SELECT p.grundpreis, p.arbeitspreis FROM public.supply_contracts c JOIN public.contract_prices p ON p.contract_id = c.id
    WHERE c.meter_id = y.meter_id AND c.starts_on <= d.day AND (c.ends_before IS NULL OR d.day < c.ends_before) AND p.valid_from <= d.day
    ORDER BY p.valid_from DESC LIMIT 1
  ) price ON true
  WHERE d.day IS NOT NULL;

-- Rows change one by one, so a moved boundary may overlap for a moment. The new
-- structure was checked for overlaps with every write.
ALTER TABLE public.contracts DISABLE TRIGGER guard_billing_period;
DELETE FROM public.rates;
UPDATE public.contracts c SET period_start = y.starts_on, period_end = y.ends_before, settlement_amount = y.settlement_amount, settlement_date = y.settlement_date
  FROM public.billing_years y WHERE y.id = c.id;
INSERT INTO public.contracts (id, meter_id, period_start, period_end, settlement_amount, settlement_date)
  SELECT y.id, y.meter_id, y.starts_on, y.ends_before, y.settlement_amount, y.settlement_date FROM public.billing_years y
  WHERE NOT EXISTS (SELECT 1 FROM public.contracts c WHERE c.id = y.id);
UPDATE public.contracts c SET provider = s.provider FROM public.supply_contracts s
  WHERE s.meter_id = c.meter_id AND s.starts_on <= c.period_start AND (s.ends_before IS NULL OR c.period_start < s.ends_before);
ALTER TABLE public.contracts ENABLE TRIGGER guard_billing_period;
INSERT INTO public.rates (contract_id, effective_from, grundpreis, arbeitspreis, abschlag, umrechnungsfaktor)
  SELECT year_id, day, grundpreis, arbeitspreis, abschlag, umrechnungsfaktor FROM pg_temp.conditions c
  WHERE num_nulls(grundpreis, arbeitspreis, abschlag, umrechnungsfaktor) = 0;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.contracts) <> (SELECT count(*) FROM public.billing_years) THEN RAISE EXCEPTION 'Nicht jedes Abrechnungsjahr wurde zurückgeschrieben'; END IF;
END;
$$;
-- Not carried back. The old app calculates with the entry from `applies_instead` until
-- these are entered there by hand; without one it shows no forecast.
SELECT m.name, c.*, (SELECT max(r.effective_from) FROM public.rates r WHERE r.contract_id = c.year_id AND r.effective_from <= c.day) AS applies_instead FROM pg_temp.conditions c JOIN public.billing_years y ON y.id = c.year_id JOIN public.meters m ON m.id = y.meter_id
  WHERE num_nulls(c.grundpreis, c.arbeitspreis, c.abschlag, c.umrechnungsfaktor) > 0 ORDER BY 1, 3;
COMMIT;
