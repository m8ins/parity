-- Checks the write functions after the cutover, with invented data. Rolls back.
-- Every line is an assertion; the script ends without output when all hold.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000000aa', 'writes@example.test'), ('00000000-0000-4000-8000-0000000000bb', 'other@example.test');
CREATE TEMP TABLE ids (name text PRIMARY KEY, id uuid);
GRANT ALL ON ids TO authenticated;
CREATE FUNCTION pg_temp.refused(code text, command text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE command;
  RAISE EXCEPTION 'nicht abgelehnt: %', command USING ERRCODE = 'P0004';
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> code THEN RAISE EXCEPTION '% statt %: % (%)', SQLSTATE, code, SQLERRM, command; END IF;
END;
$$;
CREATE FUNCTION pg_temp.req(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid $$;
CREATE FUNCTION pg_temp.year(which text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM ids WHERE name = which $$;
CREATE FUNCTION pg_temp.state(which text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT to_jsonb(y) - 'id' - 'meter_id' - 'created_at' - 'updated_at' || jsonb_build_object('provider', (SELECT provider FROM public.supply_contracts c
    WHERE c.meter_id = y.meter_id AND c.starts_on <= y.starts_on AND (c.ends_before IS NULL OR y.starts_on < c.ends_before)))
  FROM public.billing_years y WHERE y.id = pg_temp.year(which) $$;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000aa', true) \g /dev/null
SET LOCAL ROLE authenticated;

DO $$
DECLARE m uuid; full_meter jsonb; y uuid; n uuid; k uuid; s jsonb;
BEGIN
  -- Setup: everything at once, repeatable, all or nothing.
  full_meter := '{"name":"Gas","type":"gas","provider":" Stadtwerke ","starts_on":"2025-01-01","grundpreis":10,"arbeitspreis":12,"abschlag":100,"umrechnungsfaktor":10,"expected_usage":15000,"readings":[{"date":"2025-01-01","value":100},{"date":"2026-01-01","value":1600}]}';
  m := public.create_meter(pg_temp.req(1), full_meter);
  ASSERT m = public.create_meter(pg_temp.req(1), full_meter);
  ASSERT (SELECT count(*) FROM public.meters) = 1 AND (SELECT count(*) FROM public.readings) = 2;
  PERFORM pg_temp.refused('22023', format('SELECT public.create_meter(pg_temp.req(1), %L)', full_meter || '{"name":"Anders"}'));
  PERFORM pg_temp.refused('22023', format('SELECT public.create_meter(pg_temp.req(2), %L)', full_meter || '{"readings":[]}'));
  PERFORM pg_temp.refused('23514', format('SELECT public.create_meter(pg_temp.req(2), %L)', full_meter || '{"arbeitspreis":-1}'));
  ASSERT (SELECT count(*) FROM public.meters) = 1;
  k := public.create_meter(pg_temp.req(3), '{"name":"Strom","type":"electricity","starts_on":"2026-01-01","readings":[{"date":"2026-01-01","value":5}]}');
  ASSERT (SELECT count(*) FROM public.contract_prices p JOIN public.supply_contracts c ON c.id = p.contract_id WHERE c.meter_id = k) = 0;
  SELECT id INTO y FROM public.billing_years WHERE meter_id = m;
  INSERT INTO ids VALUES ('meter', m), ('first', y);
  ASSERT pg_temp.state('first') @> '{"provider":"Stadtwerke","expected_usage":15000,"ends_before":null}';

  -- Values: independent, protected against competing changes, archived.
  PERFORM public.change_year_value(pg_temp.req(4), jsonb_build_object('year_id', y, 'kind', 'payment', 'valid_from', '2025-06-01', 'expected', null, 'entry', '{"abschlag":120}'::jsonb));
  PERFORM public.change_year_value(pg_temp.req(4), jsonb_build_object('year_id', y, 'kind', 'payment', 'valid_from', '2025-06-01', 'expected', null, 'entry', '{"abschlag":120}'::jsonb));
  ASSERT (SELECT array_agg(abschlag ORDER BY valid_from) FROM public.year_payments WHERE year_id = y) = ARRAY[100, 120]::numeric[];
  PERFORM pg_temp.refused('40001', format('SELECT public.change_year_value(pg_temp.req(5), %L)', jsonb_build_object('year_id', y, 'kind', 'payment', 'valid_from', '2025-06-01', 'expected', null, 'entry', '{"abschlag":1}'::jsonb)));
  PERFORM public.change_year_value(pg_temp.req(6), jsonb_build_object('year_id', y, 'kind', 'price', 'valid_from', '2025-01-01', 'expected', '{"grundpreis":10.00,"arbeitspreis":12}'::jsonb, 'entry', '{"grundpreis":11,"arbeitspreis":null}'::jsonb));
  ASSERT (SELECT previous FROM public.split_revisions WHERE kind = 'price') = '{"grundpreis":10,"arbeitspreis":12,"valid_from":"2025-01-01"}';
  PERFORM public.change_year_value(pg_temp.req(7), jsonb_build_object('year_id', y, 'kind', 'factor', 'valid_from', '2025-01-01', 'expected', '{"umrechnungsfaktor":10}'::jsonb, 'entry', null));
  ASSERT (SELECT count(*) FROM public.year_gas_factors) = 0;
  PERFORM pg_temp.refused('22023', format('SELECT public.change_year_value(pg_temp.req(8), %L)', jsonb_build_object('year_id', y, 'kind', 'payment', 'valid_from', '2024-12-31', 'expected', null, 'entry', '{"abschlag":1}'::jsonb)));

  -- Year data: only the changed fields are compared, repeating is safe.
  s := pg_temp.state('first');
  PERFORM pg_temp.refused('22023', format('SELECT public.save_billing_year(%L, %L, %L)', y, s, '{"settlement_amount":5,"settlement_date":"2026-01-10"}'));
  PERFORM public.save_billing_year(y, s, '{"ends_before":"2026-01-01","settlement_amount":-17.5,"settlement_date":"2026-01-10"}');
  PERFORM public.save_billing_year(y, s, '{"ends_before":"2026-01-01","settlement_amount":-17.5,"settlement_date":"2026-01-10"}');
  PERFORM public.save_billing_year(y, s, '{"expected_usage":14000}');
  PERFORM pg_temp.refused('40001', format('SELECT public.save_billing_year(%L, %L, %L)', y, s, '{"ends_before":"2026-02-01"}'));
  ASSERT pg_temp.state('first') @> '{"ends_before":"2026-01-01","settlement_amount":-17.5,"expected_usage":14000}';

  -- Next year: same provider keeps the contract, entries stored for later move along.
  RESET ROLE;
  INSERT INTO public.year_payments VALUES (y, '2026-01-01', 1), (y, '2026-05-01', 140);
  SET LOCAL ROLE authenticated;
  PERFORM pg_temp.refused('40001', format('SELECT public.start_billing_year(pg_temp.req(9), %L)', jsonb_build_object('year_id', y, 'expected_end', null, 'starts_on', '2026-01-01')));
  s := jsonb_build_object('year_id', y, 'expected_end', '2026-01-01', 'starts_on', '2026-01-01', 'ends_before', '2027-01-01', 'provider', 'stadtwerke', 'grundpreis', 11, 'arbeitspreis', 13, 'abschlag', 130, 'umrechnungsfaktor', 10.4);
  n := public.start_billing_year(pg_temp.req(10), s);
  ASSERT n = public.start_billing_year(pg_temp.req(10), s);
  INSERT INTO ids VALUES ('second', n);
  ASSERT pg_temp.state('second') @> '{"expected_usage":14000}';
  ASSERT (SELECT count(*) FROM public.billing_years WHERE meter_id = m) = 2 AND (SELECT count(*) FROM public.supply_contracts WHERE meter_id = m) = 1;
  ASSERT (SELECT array_agg(abschlag ORDER BY valid_from) FROM public.year_payments WHERE year_id = n) = ARRAY[130, 140]::numeric[];
  ASSERT (SELECT max(valid_from) FROM public.year_payments WHERE year_id = y) = '2025-06-01';
  ASSERT (SELECT array_agg(arbeitspreis ORDER BY valid_from) FROM public.contract_prices p JOIN public.supply_contracts c ON c.id = p.contract_id WHERE c.meter_id = m) = ARRAY[NULL, 13]::numeric[];
  PERFORM pg_temp.refused('40001', format('SELECT public.start_billing_year(pg_temp.req(11), %L)', s));
  -- Moving a boundary into the neighbour is refused.
  PERFORM pg_temp.refused('22023', format('SELECT public.save_billing_year(%L, %L, %L)', y, pg_temp.state('first'), '{"ends_before":"2026-03-01"}'));

  -- A late correction in the first year leaves the second one alone.
  RESET ROLE;
  DELETE FROM public.contract_prices WHERE valid_from = '2026-01-01' AND contract_id = (SELECT id FROM public.supply_contracts WHERE meter_id = m);
  SET LOCAL ROLE authenticated;
  PERFORM public.change_year_value(pg_temp.req(15), jsonb_build_object('year_id', y, 'kind', 'price', 'valid_from', '2025-10-01', 'expected', null, 'entry', '{"grundpreis":11,"arbeitspreis":14}'::jsonb));
  ASSERT (SELECT array_agg(grundpreis || ':' || COALESCE(arbeitspreis::text, '-') ORDER BY valid_from) FROM public.contract_prices p JOIN public.supply_contracts c ON c.id = p.contract_id WHERE c.meter_id = m) = ARRAY['11:-', '11:14', '11:-'];
  PERFORM public.change_year_value(pg_temp.req(16), jsonb_build_object('year_id', n, 'kind', 'price', 'valid_from', '2026-01-01', 'expected', '{"grundpreis":11,"arbeitspreis":null}'::jsonb, 'entry', '{"grundpreis":11,"arbeitspreis":13}'::jsonb));
  -- A moved start takes the price along in a contract that runs on, too.
  PERFORM public.save_billing_year(n, pg_temp.state('second'), '{"starts_on":"2026-01-10"}');
  ASSERT (SELECT max(valid_from) FROM public.contract_prices p JOIN public.supply_contracts c ON c.id = p.contract_id WHERE c.meter_id = m) = '2026-01-10';
  PERFORM public.save_billing_year(n, pg_temp.state('second'), '{"starts_on":"2026-01-01"}');

  -- The usage of the old bill reaches the next year until that one has its own.
  PERFORM public.save_billing_year(y, pg_temp.state('first'), '{"expected_usage":3100}');
  ASSERT pg_temp.state('second') @> '{"expected_usage":3100}';
  PERFORM public.save_billing_year(n, pg_temp.state('second'), '{"expected_usage":2900}');
  PERFORM public.save_billing_year(y, pg_temp.state('first'), '{"expected_usage":3000}');
  ASSERT pg_temp.state('second') @> '{"expected_usage":2900}';
  -- An older bill without a date does not block other corrections.
  RESET ROLE;
  UPDATE public.billing_years SET settlement_date = NULL WHERE id = y;
  SET LOCAL ROLE authenticated;
  PERFORM public.save_billing_year(y, pg_temp.state('first'), '{"provider":"Stadtwerke"}');
  PERFORM public.save_billing_year(y, pg_temp.state('first'), '{"expected_usage":3050}');
  PERFORM pg_temp.refused('22023', format('SELECT public.save_billing_year(%L, %L, %L)', y, pg_temp.state('first'), '{"settlement_amount":-20}'));
  PERFORM public.save_billing_year(y, pg_temp.state('first'), '{"settlement_date":"2026-01-10"}');

  -- Another provider in the middle of the year ends contract and year.
  PERFORM public.change_year_value(pg_temp.req(12), jsonb_build_object('year_id', n, 'kind', 'price', 'valid_from', '2026-09-01', 'expected', null, 'entry', '{"grundpreis":9,"arbeitspreis":15}'::jsonb));
  k := public.start_billing_year(pg_temp.req(13), jsonb_build_object('year_id', n, 'expected_end', '2027-01-01', 'starts_on', '2026-07-01', 'ends_before', null, 'provider', 'Neu', 'grundpreis', 8, 'arbeitspreis', 11, 'abschlag', 90, 'umrechnungsfaktor', 10.4));
  INSERT INTO ids VALUES ('third', k);
  ASSERT (SELECT array_agg(ends_before ORDER BY starts_on) FROM public.supply_contracts WHERE meter_id = m) = ARRAY['2026-07-01', NULL]::date[];
  ASSERT pg_temp.state('second') @> '{"ends_before":"2026-07-01","provider":"Stadtwerke"}' AND pg_temp.state('third') @> '{"provider":"Neu"}';
  ASSERT (SELECT array_agg(p.arbeitspreis ORDER BY valid_from) FROM public.contract_prices p JOIN public.supply_contracts c ON c.id = p.contract_id WHERE c.provider = 'Neu') = ARRAY[11, 15]::numeric[];
  -- A moved start takes contract, prices and payments along.
  PERFORM public.save_billing_year(k, pg_temp.state('third'), '{"starts_on":"2026-07-15","provider":"Neuer"}');
  ASSERT (SELECT starts_on FROM public.supply_contracts WHERE provider = 'Neuer') = '2026-07-15';
  ASSERT (SELECT min(valid_from) FROM public.year_payments WHERE year_id = k) = '2026-07-15';
  -- A gap ends the contract even with the same provider.
  PERFORM public.save_billing_year(k, pg_temp.state('third'), '{"ends_before":"2026-10-01"}');
  PERFORM public.start_billing_year(pg_temp.req(14), jsonb_build_object('year_id', k, 'expected_end', '2026-10-01', 'starts_on', '2026-11-01', 'provider', 'Neuer'));
  ASSERT (SELECT array_agg(ends_before ORDER BY starts_on) FROM public.supply_contracts WHERE provider = 'Neuer') = ARRAY['2026-10-01', NULL]::date[];

  -- No direct writes.
  PERFORM pg_temp.refused('42501', 'UPDATE public.billing_years SET ends_before = NULL');
  PERFORM pg_temp.refused('42501', 'SELECT * FROM public.split_requests');
  PERFORM pg_temp.refused('42501', format('SELECT public.check_split_meter(%L)', m));
END;
$$;
-- Another account neither sees nor changes anything.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000bb', true) \g /dev/null
DO $$
BEGIN
  ASSERT (SELECT count(*) FROM public.billing_years) = 0 AND (SELECT count(*) FROM public.split_revisions) = 0;
  PERFORM pg_temp.refused('42501', format('SELECT public.save_billing_year(%L, ''{}'', ''{"provider":"x"}'')', (SELECT id FROM ids WHERE name = 'first')));
  PERFORM pg_temp.refused('42501', format('SELECT public.change_year_value(pg_temp.req(20), %L)', jsonb_build_object('year_id', (SELECT id FROM ids WHERE name = 'first'))));
  PERFORM pg_temp.refused('42501', format('SELECT public.start_billing_year(pg_temp.req(21), %L)', jsonb_build_object('year_id', (SELECT id FROM ids WHERE name = 'first'))));
END;
$$;
ROLLBACK;
