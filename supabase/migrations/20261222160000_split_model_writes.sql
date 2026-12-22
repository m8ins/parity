-- Checked writes for supply contracts and billing years. Additive: the old tables and
-- functions keep working, nothing here is called until the app is switched over.
-- Before the cutover (supabase/cutover) every refill_split_model() discards these writes.
-- To undo: DROP the four public functions, check_split_meter(), the two tables and the column.
BEGIN;

-- What the last bill says a whole year uses. Bridges the time without own readings.
ALTER TABLE public.billing_years ADD COLUMN expected_usage numeric CHECK (expected_usage > 0 AND expected_usage < 'Infinity'); -- kWh/year

-- One receipt per request, so a repeated request returns the first outcome.
CREATE TABLE public.split_requests (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  fingerprint bytea NOT NULL,
  result_id uuid NOT NULL, -- the meter or billing year it created or changed
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, request_id)
);
-- What a correction or deletion replaced.
CREATE TABLE public.split_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year_id uuid NOT NULL REFERENCES public.billing_years(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('price', 'payment', 'factor')),
  previous jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.split_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.split_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.split_requests, public.split_revisions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.split_revisions TO authenticated;
CREATE POLICY "Owners can read revisions" ON public.split_revisions FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.billing_years y WHERE y.id = year_id));

-- What has to hold for a meter after every write. Callers hold the meter's row lock.
CREATE FUNCTION public.check_split_meter(p_meter_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.billing_years a JOIN public.billing_years b ON b.meter_id = a.meter_id AND b.starts_on > a.starts_on
      WHERE a.meter_id = p_meter_id AND (a.ends_before IS NULL OR b.starts_on < a.ends_before)) THEN
    RAISE EXCEPTION 'Abrechnungsjahre dürfen sich nicht überlappen' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.supply_contracts a JOIN public.supply_contracts b ON b.meter_id = a.meter_id AND b.starts_on > a.starts_on
      WHERE a.meter_id = p_meter_id AND (a.ends_before IS NULL OR b.starts_on < a.ends_before)) THEN
    RAISE EXCEPTION 'Verträge dürfen sich nicht überlappen' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.supply_contracts c WHERE c.meter_id = p_meter_id
      AND NOT EXISTS (SELECT 1 FROM public.billing_years y WHERE y.meter_id = c.meter_id AND y.starts_on = c.starts_on)) THEN
    RAISE EXCEPTION 'Ein Vertrag beginnt immer mit einem Abrechnungsjahr' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- A new meter with its contract, first billing year and readings. Prices, payment,
-- gas factor and yearly usage may be missing.
CREATE FUNCTION public.create_meter(p_request_id uuid, p_payload jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account_id uuid := auth.uid();
  receipt public.split_requests%ROWTYPE;
  today date := (now() AT TIME ZONE 'Europe/Berlin')::date;
  kind text := p_payload->>'type';
  starts date;
  new_meter uuid;
  new_contract uuid;
  new_year uuid;
BEGIN
  IF account_id IS NULL THEN RAISE EXCEPTION 'Anmeldung erforderlich' USING ERRCODE = '28000'; END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Ungültiger Auftrag' USING ERRCODE = '22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text || p_request_id::text, 8));
  SELECT * INTO receipt FROM public.split_requests WHERE user_id = account_id AND request_id = p_request_id;
  IF FOUND THEN
    IF receipt.fingerprint IS DISTINCT FROM public.request_fingerprint_v1(p_payload) THEN RAISE EXCEPTION 'Auftrag bereits mit anderen Angaben verwendet' USING ERRCODE = '22023'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.meters WHERE id = receipt.result_id) THEN RAISE EXCEPTION 'Der eingerichtete Zähler wurde gelöscht' USING ERRCODE = '22023'; END IF;
    RETURN receipt.result_id;
  END IF;
  starts := (p_payload->>'starts_on')::date;
  IF length(btrim(COALESCE(p_payload->>'name', ''))) < 2 OR kind IS NULL OR kind NOT IN ('electricity', 'gas') THEN
    RAISE EXCEPTION 'Name oder Zählertyp ungültig' USING ERRCODE = '22023';
  END IF;
  IF starts IS NULL OR NOT isfinite(starts) OR starts > today THEN RAISE EXCEPTION 'Beginn ungültig' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(p_payload->'readings') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'readings') = 0
    OR EXISTS (SELECT 1 FROM jsonb_to_recordset(p_payload->'readings') r(date date, value numeric)
      WHERE r.date IS NULL OR r.value IS NULL OR r.date < starts) THEN
    RAISE EXCEPTION 'Mindestens eine gültige Ablesung ab dem Beginn erforderlich' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.meters (user_id, name, type, monthly_distribution)
    VALUES (account_id, btrim(p_payload->>'name'), kind,
      CASE WHEN kind = 'gas' THEN ARRAY[.170,.150,.120,.080,.040,.020,.015,.015,.035,.090,.120,.145]::numeric[]
      ELSE array_fill((1.0/12)::numeric, ARRAY[12]) END) RETURNING id INTO new_meter;
  INSERT INTO public.supply_contracts (meter_id, provider, starts_on)
    VALUES (new_meter, NULLIF(btrim(p_payload->>'provider'), ''), starts) RETURNING id INTO new_contract;
  IF COALESCE(p_payload->>'grundpreis', p_payload->>'arbeitspreis') IS NOT NULL THEN
    INSERT INTO public.contract_prices (contract_id, valid_from, grundpreis, arbeitspreis)
      VALUES (new_contract, starts, (p_payload->>'grundpreis')::numeric, (p_payload->>'arbeitspreis')::numeric);
  END IF;
  INSERT INTO public.billing_years (meter_id, starts_on, expected_usage)
    VALUES (new_meter, starts, (p_payload->>'expected_usage')::numeric) RETURNING id INTO new_year;
  IF p_payload->>'abschlag' IS NOT NULL THEN
    INSERT INTO public.year_payments (year_id, valid_from, abschlag) VALUES (new_year, starts, (p_payload->>'abschlag')::numeric);
  END IF;
  IF kind = 'gas' AND p_payload->>'umrechnungsfaktor' IS NOT NULL THEN
    INSERT INTO public.year_gas_factors (year_id, valid_from, umrechnungsfaktor) VALUES (new_year, starts, (p_payload->>'umrechnungsfaktor')::numeric);
  END IF;
  -- Future dates and invalid values are refused by the table's own trigger.
  INSERT INTO public.readings (meter_id, date, value)
    SELECT new_meter, r.date, r.value FROM jsonb_to_recordset(p_payload->'readings') r(date date, value numeric);
  INSERT INTO public.split_requests (user_id, request_id, fingerprint, result_id)
    VALUES (account_id, p_request_id, public.request_fingerprint_v1(p_payload), new_meter);
  RETURN new_meter;
END;
$$;

-- Sets or removes what applies from one day on: a price, a payment or a gas factor.
-- `expected` is the entry the person saw on that day, null when there was none.
CREATE FUNCTION public.change_year_value(p_request_id uuid, p_payload jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account_id uuid := auth.uid();
  receipt public.split_requests%ROWTYPE;
  billing_year public.billing_years%ROWTYPE;
  supply uuid;
  kind text := p_payload->>'kind';
  entry jsonb := p_payload->'entry';
  day date;
  previous jsonb;
BEGIN
  IF account_id IS NULL THEN RAISE EXCEPTION 'Anmeldung erforderlich' USING ERRCODE = '28000'; END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Ungültiger Auftrag' USING ERRCODE = '22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text || p_request_id::text, 8));
  PERFORM 1 FROM public.meters m JOIN public.billing_years y ON y.meter_id = m.id
    WHERE y.id = (p_payload->>'year_id')::uuid AND m.user_id = account_id FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Abrechnungsjahr nicht verfügbar' USING ERRCODE = '42501'; END IF;
  SELECT * INTO billing_year FROM public.billing_years WHERE id = (p_payload->>'year_id')::uuid;
  SELECT * INTO receipt FROM public.split_requests WHERE user_id = account_id AND request_id = p_request_id;
  IF FOUND THEN
    IF receipt.fingerprint IS DISTINCT FROM public.request_fingerprint_v1(p_payload) THEN RAISE EXCEPTION 'Auftrag bereits mit anderen Angaben verwendet' USING ERRCODE = '22023'; END IF;
    RETURN receipt.result_id;
  END IF;

  day := (p_payload->>'valid_from')::date;
  IF day IS NULL OR NOT isfinite(day) OR day < billing_year.starts_on OR day >= billing_year.ends_before THEN
    RAISE EXCEPTION 'Datum außerhalb des Abrechnungsjahres' USING ERRCODE = '22023';
  END IF;
  IF kind = 'price' THEN
    SELECT c.id INTO supply FROM public.supply_contracts c
      WHERE c.meter_id = billing_year.meter_id AND c.starts_on <= day AND (c.ends_before IS NULL OR day < c.ends_before);
    IF NOT FOUND THEN RAISE EXCEPTION 'An diesem Tag läuft kein Vertrag' USING ERRCODE = '22023'; END IF;
    SELECT jsonb_build_object('grundpreis', p.grundpreis, 'arbeitspreis', p.arbeitspreis) INTO previous
      FROM public.contract_prices p WHERE p.contract_id = supply AND p.valid_from = day;
  ELSIF kind = 'payment' THEN
    SELECT jsonb_build_object('abschlag', p.abschlag) INTO previous FROM public.year_payments p WHERE p.year_id = billing_year.id AND p.valid_from = day;
  ELSIF kind = 'factor' AND EXISTS (SELECT 1 FROM public.meters m WHERE m.id = billing_year.meter_id AND m.type = 'gas') THEN
    SELECT jsonb_build_object('umrechnungsfaktor', f.umrechnungsfaktor) INTO previous FROM public.year_gas_factors f WHERE f.year_id = billing_year.id AND f.valid_from = day;
  ELSE
    RAISE EXCEPTION 'Ungültige Angabe' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(p_payload->'expected', 'null'::jsonb) IS DISTINCT FROM previous THEN
    RAISE EXCEPTION 'Inzwischen geändert. Bitte neu laden und prüfen.' USING ERRCODE = '40001';
  END IF;
  IF previous IS NOT NULL THEN
    INSERT INTO public.split_revisions (year_id, kind, previous) VALUES (billing_year.id, kind, previous || jsonb_build_object('valid_from', day));
  END IF;

  IF jsonb_typeof(entry) IS DISTINCT FROM 'object' THEN
    IF previous IS NULL THEN RAISE EXCEPTION 'Kein Eintrag an diesem Tag' USING ERRCODE = '22023'; END IF;
    IF kind = 'price' THEN DELETE FROM public.contract_prices WHERE contract_id = supply AND valid_from = day;
    ELSIF kind = 'payment' THEN DELETE FROM public.year_payments WHERE year_id = billing_year.id AND valid_from = day;
    ELSE DELETE FROM public.year_gas_factors WHERE year_id = billing_year.id AND valid_from = day;
    END IF;
  ELSIF kind = 'price' THEN
    IF COALESCE(entry->>'grundpreis', entry->>'arbeitspreis') IS NULL THEN RAISE EXCEPTION 'Mindestens ein Preis erforderlich' USING ERRCODE = '22023'; END IF;
    INSERT INTO public.contract_prices (contract_id, valid_from, grundpreis, arbeitspreis)
      VALUES (supply, day, (entry->>'grundpreis')::numeric, (entry->>'arbeitspreis')::numeric)
      ON CONFLICT (contract_id, valid_from) DO UPDATE SET grundpreis = EXCLUDED.grundpreis, arbeitspreis = EXCLUDED.arbeitspreis;
  ELSIF kind = 'payment' THEN
    INSERT INTO public.year_payments (year_id, valid_from, abschlag) VALUES (billing_year.id, day, (entry->>'abschlag')::numeric)
      ON CONFLICT (year_id, valid_from) DO UPDATE SET abschlag = EXCLUDED.abschlag;
  ELSE
    INSERT INTO public.year_gas_factors (year_id, valid_from, umrechnungsfaktor) VALUES (billing_year.id, day, (entry->>'umrechnungsfaktor')::numeric)
      ON CONFLICT (year_id, valid_from) DO UPDATE SET umrechnungsfaktor = EXCLUDED.umrechnungsfaktor;
  END IF;
  INSERT INTO public.split_requests (user_id, request_id, fingerprint, result_id)
    VALUES (account_id, p_request_id, public.request_fingerprint_v1(p_payload), billing_year.id);
  RETURN billing_year.id;
END;
$$;

-- Changes a year's own data: dates, settlement, yearly usage and the provider of the
-- contract it begins with. `p_target` names exact values, so repeating it is safe.
CREATE FUNCTION public.save_billing_year(p_year_id uuid, p_expected jsonb, p_target jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  y public.billing_years%ROWTYPE;
  supply public.supply_contracts%ROWTYPE;
  current_state jsonb;
  target jsonb;
  starts date;
  ends date;
  settled numeric;
  settled_on date;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Anmeldung erforderlich' USING ERRCODE = '28000'; END IF;
  PERFORM 1 FROM public.meters m JOIN public.billing_years b ON b.meter_id = m.id
    WHERE b.id = p_year_id AND m.user_id = auth.uid() FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Abrechnungsjahr nicht verfügbar' USING ERRCODE = '42501'; END IF;
  SELECT * INTO y FROM public.billing_years WHERE id = p_year_id FOR UPDATE;
  SELECT * INTO supply FROM public.supply_contracts c
    WHERE c.meter_id = y.meter_id AND c.starts_on <= y.starts_on AND (c.ends_before IS NULL OR y.starts_on < c.ends_before);
  current_state := jsonb_build_object('starts_on', y.starts_on, 'ends_before', y.ends_before, 'settlement_amount', y.settlement_amount,
    'settlement_date', y.settlement_date, 'expected_usage', y.expected_usage, 'provider', supply.provider);
  IF jsonb_typeof(p_target) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_target) k WHERE NOT current_state ? k) THEN
    RAISE EXCEPTION 'Ungültige Angaben' USING ERRCODE = '22023';
  END IF;
  target := current_state || p_target;
  target := target || jsonb_build_object('provider', NULLIF(btrim(target->>'provider'), ''));
  IF target = current_state THEN RETURN current_state; END IF;
  -- Only what is about to change has to be as the person saw it.
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_target) k WHERE p_expected->k IS DISTINCT FROM current_state->k) THEN
    RAISE EXCEPTION 'Das Abrechnungsjahr wurde inzwischen geändert. Bitte neu laden.' USING ERRCODE = '40001';
  END IF;
  starts := (target->>'starts_on')::date; ends := (target->>'ends_before')::date;
  settled := (target->>'settlement_amount')::numeric; settled_on := (target->>'settlement_date')::date;
  IF starts IS NULL OR NOT isfinite(starts) OR (ends IS NOT NULL AND (NOT isfinite(ends) OR ends <= starts)) THEN
    RAISE EXCEPTION 'Ungültige Grenzen des Abrechnungsjahres' USING ERRCODE = '22023';
  END IF;
  IF (settled IS NULL) <> (settled_on IS NULL) OR (settled IS NOT NULL AND (ends IS NULL OR settled::text IN ('NaN', 'Infinity', '-Infinity')
      OR NOT isfinite(settled_on) OR settled_on < starts OR settled_on > (now() AT TIME ZONE 'Europe/Berlin')::date)) THEN
    RAISE EXCEPTION 'Abrechnung braucht Jahresende, Betrag und gültiges Datum' USING ERRCODE = '22023';
  END IF;

  IF starts <> y.starts_on THEN
    -- What applied from the first day still does. Later entries must not fall outside.
    IF EXISTS (SELECT 1 FROM public.year_payments p WHERE p.year_id = y.id AND p.valid_from > y.starts_on AND p.valid_from <= starts)
      OR EXISTS (SELECT 1 FROM public.year_gas_factors f WHERE f.year_id = y.id AND f.valid_from > y.starts_on AND f.valid_from <= starts)
      OR (supply.starts_on = y.starts_on AND EXISTS (SELECT 1 FROM public.contract_prices p WHERE p.contract_id = supply.id AND p.valid_from > y.starts_on AND p.valid_from <= starts)) THEN
      RAISE EXCEPTION 'Der Beginn würde spätere Preise oder Abschläge ausschließen' USING ERRCODE = '22023';
    END IF;
    UPDATE public.year_payments SET valid_from = starts WHERE year_id = y.id AND valid_from = y.starts_on;
    UPDATE public.year_gas_factors SET valid_from = starts WHERE year_id = y.id AND valid_from = y.starts_on;
    IF supply.starts_on = y.starts_on THEN
      UPDATE public.supply_contracts SET starts_on = starts WHERE id = supply.id;
      UPDATE public.contract_prices SET valid_from = starts WHERE contract_id = supply.id AND valid_from = y.starts_on;
    END IF;
  END IF;
  -- A contract that ended with this year still does.
  UPDATE public.supply_contracts SET ends_before = ends WHERE meter_id = y.meter_id AND ends_before = y.ends_before;
  UPDATE public.supply_contracts SET provider = target->>'provider' WHERE id = supply.id;
  UPDATE public.billing_years SET starts_on = starts, ends_before = ends, settlement_amount = settled, settlement_date = settled_on,
    expected_usage = (target->>'expected_usage')::numeric WHERE id = y.id;
  PERFORM public.check_split_meter(y.meter_id);
  RETURN target;
END;
$$;

-- Starts the year after the newest one. The same provider without a gap keeps its contract,
-- so prices run on unless they change. Otherwise the contract ends and a new one starts.
CREATE FUNCTION public.start_billing_year(p_request_id uuid, p_payload jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account_id uuid := auth.uid();
  receipt public.split_requests%ROWTYPE;
  y public.billing_years%ROWTYPE;
  supply public.supply_contracts%ROWTYPE;
  previous_supply uuid;
  running public.contract_prices%ROWTYPE;
  starts date;
  ends date;
  target_provider text := NULLIF(btrim(p_payload->>'provider'), '');
  base numeric := (p_payload->>'grundpreis')::numeric;
  price numeric := (p_payload->>'arbeitspreis')::numeric;
  next_year uuid;
BEGIN
  IF account_id IS NULL THEN RAISE EXCEPTION 'Anmeldung erforderlich' USING ERRCODE = '28000'; END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Ungültiger Auftrag' USING ERRCODE = '22023'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account_id::text || p_request_id::text, 8));
  PERFORM 1 FROM public.meters m JOIN public.billing_years b ON b.meter_id = m.id
    WHERE b.id = (p_payload->>'year_id')::uuid AND m.user_id = account_id FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'Abrechnungsjahr nicht verfügbar' USING ERRCODE = '42501'; END IF;
  SELECT * INTO receipt FROM public.split_requests WHERE user_id = account_id AND request_id = p_request_id;
  IF FOUND THEN
    IF receipt.fingerprint IS DISTINCT FROM public.request_fingerprint_v1(p_payload) THEN RAISE EXCEPTION 'Auftrag bereits mit anderen Angaben verwendet' USING ERRCODE = '22023'; END IF;
    RETURN receipt.result_id;
  END IF;
  SELECT * INTO y FROM public.billing_years WHERE id = (p_payload->>'year_id')::uuid FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.billing_years b WHERE b.meter_id = y.meter_id AND b.starts_on > y.starts_on) THEN
    RAISE EXCEPTION 'Es gibt schon ein späteres Abrechnungsjahr' USING ERRCODE = '40001';
  END IF;
  starts := (p_payload->>'starts_on')::date; ends := (p_payload->>'ends_before')::date;
  IF starts IS NULL OR NOT isfinite(starts) OR starts <= y.starts_on OR (ends IS NOT NULL AND (NOT isfinite(ends) OR ends <= starts)) THEN
    RAISE EXCEPTION 'Ungültige Grenzen des Abrechnungsjahres' USING ERRCODE = '22023';
  END IF;
  IF p_payload->'expected_end' IS DISTINCT FROM COALESCE(to_jsonb(y.ends_before), 'null'::jsonb) THEN
    RAISE EXCEPTION 'Das bisherige Ende wurde inzwischen geändert. Bitte neu laden.' USING ERRCODE = '40001';
  END IF;
  IF y.ends_before IS NULL OR starts < y.ends_before THEN
    IF y.settlement_amount IS NOT NULL THEN RAISE EXCEPTION 'Das abgerechnete Jahr würde gekürzt' USING ERRCODE = '22023'; END IF;
    UPDATE public.billing_years SET ends_before = starts WHERE id = y.id;
  END IF;
  INSERT INTO public.billing_years (meter_id, starts_on, ends_before) VALUES (y.meter_id, starts, ends) RETURNING id INTO next_year;

  SELECT * INTO supply FROM public.supply_contracts c WHERE c.meter_id = y.meter_id ORDER BY c.starts_on DESC LIMIT 1;
  -- Unknown providers count as different ones, as in refill_split_model().
  IF supply.ends_before IS NULL AND lower(supply.provider) = lower(target_provider) AND (y.ends_before IS NULL OR starts <= y.ends_before) THEN
    SELECT * INTO running FROM public.contract_prices p WHERE p.contract_id = supply.id AND p.valid_from <= starts ORDER BY p.valid_from DESC LIMIT 1;
    IF (running.grundpreis, running.arbeitspreis) IS DISTINCT FROM (base, price) THEN
      INSERT INTO public.contract_prices (contract_id, valid_from, grundpreis, arbeitspreis) VALUES (supply.id, starts, base, price)
        ON CONFLICT (contract_id, valid_from) DO UPDATE SET grundpreis = EXCLUDED.grundpreis, arbeitspreis = EXCLUDED.arbeitspreis;
    END IF;
  ELSE
    UPDATE public.supply_contracts SET ends_before = LEAST(starts, COALESCE(y.ends_before, starts))
      WHERE id = supply.id AND (ends_before IS NULL OR ends_before > starts);
    previous_supply := supply.id;
    INSERT INTO public.supply_contracts (meter_id, provider, starts_on) VALUES (y.meter_id, target_provider, starts) RETURNING * INTO supply;
    -- Price changes stored for later were confirmed together with the new year.
    DELETE FROM public.contract_prices WHERE contract_id = previous_supply AND valid_from <= starts AND valid_from >= COALESCE(y.ends_before, starts);
    UPDATE public.contract_prices SET contract_id = supply.id WHERE contract_id = previous_supply AND valid_from > starts;
    IF COALESCE(base, price) IS NOT NULL THEN
      INSERT INTO public.contract_prices (contract_id, valid_from, grundpreis, arbeitspreis) VALUES (supply.id, starts, base, price);
    END IF;
  END IF;

  -- Payments and factors stored for later days belong to the new year now. The one
  -- from its first day on is what was just entered.
  DELETE FROM public.year_payments WHERE year_id = y.id AND valid_from <= starts AND valid_from >= COALESCE(y.ends_before, starts);
  DELETE FROM public.year_gas_factors WHERE year_id = y.id AND valid_from <= starts AND valid_from >= COALESCE(y.ends_before, starts);
  UPDATE public.year_payments SET year_id = next_year WHERE year_id = y.id AND valid_from > starts;
  UPDATE public.year_gas_factors SET year_id = next_year WHERE year_id = y.id AND valid_from > starts;
  IF p_payload->>'abschlag' IS NOT NULL THEN
    INSERT INTO public.year_payments (year_id, valid_from, abschlag) VALUES (next_year, starts, (p_payload->>'abschlag')::numeric);
  END IF;
  IF p_payload->>'umrechnungsfaktor' IS NOT NULL AND EXISTS (SELECT 1 FROM public.meters m WHERE m.id = y.meter_id AND m.type = 'gas') THEN
    INSERT INTO public.year_gas_factors (year_id, valid_from, umrechnungsfaktor) VALUES (next_year, starts, (p_payload->>'umrechnungsfaktor')::numeric);
  END IF;
  PERFORM public.check_split_meter(y.meter_id);
  INSERT INTO public.split_requests (user_id, request_id, fingerprint, result_id)
    VALUES (account_id, p_request_id, public.request_fingerprint_v1(p_payload), next_year);
  RETURN next_year;
END;
$$;

REVOKE ALL ON FUNCTION public.check_split_meter(uuid), public.create_meter(uuid, jsonb), public.change_year_value(uuid, jsonb),
  public.save_billing_year(uuid, jsonb, jsonb), public.start_billing_year(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_meter(uuid, jsonb), public.change_year_value(uuid, jsonb),
  public.save_billing_year(uuid, jsonb, jsonb), public.start_billing_year(uuid, jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
