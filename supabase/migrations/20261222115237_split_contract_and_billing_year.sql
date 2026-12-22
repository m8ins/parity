-- Adds supply contracts (provider, prices) and billing years (payments, gas factor,
-- settlement) NEXT TO public.contracts and public.rates. Those stay authoritative:
-- no existing row, function or right changes here, and the live app is unaffected.
-- To undo: DROP the five tables and refill_split_model().
BEGIN;

CREATE TABLE public.supply_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meter_id uuid NOT NULL REFERENCES public.meters(id) ON DELETE CASCADE,
  provider text,
  starts_on date NOT NULL,
  ends_before date, -- exclusive; NULL = still running
  UNIQUE (meter_id, starts_on),
  CHECK (ends_before > starts_on)
);
CREATE TABLE public.contract_prices (
  contract_id uuid NOT NULL REFERENCES public.supply_contracts(id) ON DELETE CASCADE,
  valid_from date NOT NULL,
  grundpreis numeric CHECK (grundpreis >= 0 AND grundpreis < 'Infinity'),       -- €/month, NULL = unknown
  arbeitspreis numeric CHECK (arbeitspreis >= 0 AND arbeitspreis < 'Infinity'), -- ct/kWh, NULL = unknown
  PRIMARY KEY (contract_id, valid_from)
);
CREATE TABLE public.billing_years (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meter_id uuid NOT NULL REFERENCES public.meters(id) ON DELETE CASCADE,
  starts_on date NOT NULL,
  ends_before date, -- exclusive; NULL = not confirmed, the app assumes one year
  settlement_amount numeric, -- signed €: >= 0 = Erstattung, < 0 = Nachzahlung
  settlement_date date,
  UNIQUE (meter_id, starts_on),
  CHECK (ends_before > starts_on)
);
CREATE TABLE public.year_payments (
  year_id uuid NOT NULL REFERENCES public.billing_years(id) ON DELETE CASCADE,
  valid_from date NOT NULL,
  abschlag numeric NOT NULL CHECK (abschlag >= 0 AND abschlag < 'Infinity'), -- €/month
  PRIMARY KEY (year_id, valid_from)
);
CREATE TABLE public.year_gas_factors (
  year_id uuid NOT NULL REFERENCES public.billing_years(id) ON DELETE CASCADE,
  valid_from date NOT NULL,
  umrechnungsfaktor numeric NOT NULL CHECK (umrechnungsfaktor > 0 AND umrechnungsfaktor < 'Infinity'), -- kWh/m³
  PRIMARY KEY (year_id, valid_from)
);

ALTER TABLE public.supply_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contract_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.year_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.year_gas_factors ENABLE ROW LEVEL SECURITY;

-- Read only for owners. Writes will go through checked functions, as before.
REVOKE ALL ON public.supply_contracts, public.contract_prices, public.billing_years,
  public.year_payments, public.year_gas_factors FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.supply_contracts, public.contract_prices, public.billing_years,
  public.year_payments, public.year_gas_factors TO authenticated;

CREATE POLICY "Owners can read supply contracts" ON public.supply_contracts FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.meters m WHERE m.id = meter_id AND m.user_id = (SELECT auth.uid())));
CREATE POLICY "Owners can read billing years" ON public.billing_years FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.meters m WHERE m.id = meter_id AND m.user_id = (SELECT auth.uid())));
-- The parent's own policy limits these to the owner.
CREATE POLICY "Owners can read contract prices" ON public.contract_prices FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.supply_contracts c WHERE c.id = contract_id));
CREATE POLICY "Owners can read year payments" ON public.year_payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.billing_years y WHERE y.id = year_id));
CREATE POLICY "Owners can read year gas factors" ON public.year_gas_factors FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.billing_years y WHERE y.id = year_id));

-- Rebuilds all five tables from contracts and rates. Repeatable: discards whatever
-- they held, so it may only run while the old tables are authoritative.
-- Returns the conditions it left out because they never applied.
CREATE FUNCTION public.refill_split_model()
RETURNS TABLE (period_id uuid, rate_id uuid, effective_from date)
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Reads go on. EXCLUSIVE also waits for the row locks the app's functions take first,
  -- which a weaker lock would run into as a deadlock.
  LOCK TABLE public.meters, public.contracts, public.rates IN EXCLUSIVE MODE;
  IF EXISTS (SELECT 1 FROM public.rates r GROUP BY r.contract_id, r.effective_from HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Zwei Konditionen am selben Tag. Bitte zuerst klären.' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.contracts a JOIN public.contracts b ON a.meter_id = b.meter_id AND a.id <> b.id
      AND a.period_start <= b.period_start AND (a.period_end IS NULL OR b.period_start < a.period_end)) THEN
    RAISE EXCEPTION 'Überlappende Abrechnungszeiträume. Bitte zuerst klären.' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.supply_contracts;
  DELETE FROM public.billing_years;
  DROP TABLE IF EXISTS pg_temp.split_periods, pg_temp.split_rates;

  INSERT INTO public.billing_years (id, meter_id, starts_on, ends_before, settlement_amount, settlement_date)
    SELECT c.id, c.meter_id, c.period_start, c.period_end, c.settlement_amount, c.settlement_date FROM public.contracts c;

  -- Adjoining periods with the same named provider are one supply contract, which
  -- takes the id of its first period and so keeps it when refilled.
  CREATE TEMP TABLE split_periods ON COMMIT DROP AS
    WITH named AS (
      SELECT c.id, c.meter_id, c.period_start, c.period_end, NULLIF(btrim(c.provider), '') AS provider FROM public.contracts c
    ), neighbours AS (
      SELECT n.*, lead(n.period_start) OVER w IS NULL AS is_last,
        COALESCE(lower(n.provider) = lower(lag(n.provider) OVER w) AND n.period_start = lag(n.period_end) OVER w, false) AS continues
      FROM named n WINDOW w AS (PARTITION BY n.meter_id ORDER BY n.period_start)
    ), numbered AS (
      SELECT n.*, count(*) FILTER (WHERE NOT n.continues) OVER (PARTITION BY n.meter_id ORDER BY n.period_start) AS nr FROM neighbours n
    )
    SELECT n.*, first_value(n.id) OVER (PARTITION BY n.meter_id, n.nr ORDER BY n.period_start) AS contract_id FROM numbered n;

  -- A meter's last contract keeps running: a year's end does not end it.
  INSERT INTO public.supply_contracts (id, meter_id, provider, starts_on, ends_before)
    SELECT p.contract_id, p.meter_id, (array_agg(p.provider ORDER BY p.period_start DESC))[1], min(p.period_start),
      CASE WHEN NOT bool_or(p.is_last) THEN max(p.period_end) END
    FROM pg_temp.split_periods p GROUP BY p.contract_id, p.meter_id;

  -- Conditions that ever applied. The latest one before a period counts from its
  -- first day; later than its end only matters when no other period follows.
  CREATE TEMP TABLE split_rates ON COMMIT DROP AS
    SELECT p.id AS period_id, p.contract_id, r.id AS rate_id, greatest(r.effective_from, p.period_start) AS valid_from,
      r.grundpreis, r.arbeitspreis, r.abschlag, r.umrechnungsfaktor
    FROM pg_temp.split_periods p JOIN public.rates r ON r.contract_id = p.id
    WHERE (p.is_last OR r.effective_from < p.period_end)
      AND NOT EXISTS (SELECT 1 FROM public.rates later WHERE later.contract_id = p.id
        AND later.effective_from > r.effective_from AND later.effective_from <= p.period_start);

  -- Without conditions on a period's first day its prices are unknown. Say so, or
  -- the previous year's prices would silently fill the gap.
  INSERT INTO public.contract_prices (contract_id, valid_from, grundpreis, arbeitspreis)
    WITH prices AS (
      SELECT r.contract_id, r.valid_from, r.grundpreis, r.arbeitspreis FROM pg_temp.split_rates r
      UNION ALL
      SELECT p.contract_id, p.period_start, NULL, NULL FROM pg_temp.split_periods p
      WHERE NOT EXISTS (SELECT 1 FROM pg_temp.split_rates r WHERE r.period_id = p.id AND r.valid_from = p.period_start)
    ), compared AS (
      SELECT p.*, row_number() OVER w = 1 OR (p.grundpreis, p.arbeitspreis) IS DISTINCT FROM
        (lag(p.grundpreis) OVER w, lag(p.arbeitspreis) OVER w) AS changed
      FROM prices p WINDOW w AS (PARTITION BY p.contract_id ORDER BY p.valid_from)
    )
    SELECT c.contract_id, c.valid_from, c.grundpreis, c.arbeitspreis FROM compared c WHERE c.changed;

  INSERT INTO public.year_payments (year_id, valid_from, abschlag)
    SELECT r.period_id, r.valid_from, r.abschlag FROM (
      SELECT s.*, lag(s.abschlag) OVER (PARTITION BY s.period_id ORDER BY s.valid_from) AS before FROM pg_temp.split_rates s
    ) r WHERE r.abschlag IS DISTINCT FROM r.before;

  INSERT INTO public.year_gas_factors (year_id, valid_from, umrechnungsfaktor)
    SELECT r.period_id, r.valid_from, r.umrechnungsfaktor FROM (
      SELECT s.*, lag(s.umrechnungsfaktor) OVER (PARTITION BY s.period_id ORDER BY s.valid_from) AS before
      FROM pg_temp.split_rates s JOIN public.contracts c ON c.id = s.period_id
      JOIN public.meters m ON m.id = c.meter_id AND m.type = 'gas'
    ) r WHERE r.umrechnungsfaktor IS DISTINCT FROM r.before;

  RETURN QUERY SELECT r.contract_id, r.id, r.effective_from FROM public.rates r
    WHERE NOT EXISTS (SELECT 1 FROM pg_temp.split_rates s WHERE s.rate_id = r.id);
END;
$$;
REVOKE ALL ON FUNCTION public.refill_split_model() FROM PUBLIC, anon, authenticated;

SELECT * FROM public.refill_split_model();
COMMIT;
