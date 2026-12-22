-- Switches from contracts/rates to supply contracts and billing years. NOT a migration:
-- run once by hand, after a fresh backup and with Martin's explicit approval, right
-- before the redesign goes live. One transaction: any error leaves everything as it was.
BEGIN;
CREATE TEMP TABLE left_out ON COMMIT DROP AS SELECT * FROM public.refill_split_model();
DELETE FROM public.split_requests;
-- Earlier versions stay readable. The old structure archived all values together, so only
-- those that differ from the version after it count as changed.
INSERT INTO public.split_revisions (year_id, kind, previous, created_at)
  SELECT r.contract_id, v.kind, v.previous || jsonb_build_object('valid_from', r.previous->>'effective_from'), r.created_at
  FROM (
    SELECT c.*, COALESCE(lead(c.previous) OVER (PARTITION BY c.rate_id ORDER BY c.created_at, c.id), to_jsonb(rate)) AS following
    FROM public.condition_revisions c LEFT JOIN public.rates rate ON rate.id = c.rate_id
  ) r
  JOIN public.billing_years y ON y.id = r.contract_id JOIN public.meters m ON m.id = y.meter_id
  CROSS JOIN LATERAL (VALUES ('price', ARRAY['grundpreis', 'arbeitspreis']), ('payment', ARRAY['abschlag']), ('factor', ARRAY['umrechnungsfaktor'])) k(kind, keys)
  CROSS JOIN LATERAL (SELECT k.kind, jsonb_object_agg(key, r.previous->key) AS previous, jsonb_object_agg(key, r.following->key) AS following FROM unnest(k.keys) key) v
  WHERE (r.operation = 'delete' OR v.previous IS DISTINCT FROM v.following) AND (v.kind <> 'factor' OR m.type = 'gas');

DO $$
DECLARE meter uuid;
BEGIN
  IF (SELECT count(*) FROM public.contracts) <> (SELECT count(*) FROM public.billing_years) THEN RAISE EXCEPTION 'Nicht jeder Zeitraum wurde übernommen'; END IF;
  IF EXISTS (SELECT 1 FROM public.contracts c LEFT JOIN public.billing_years y ON y.id = c.id
      WHERE (c.meter_id, c.period_start, c.period_end, c.settlement_amount, c.settlement_date)
        IS DISTINCT FROM (y.meter_id, y.starts_on, y.ends_before, y.settlement_amount, y.settlement_date)) THEN RAISE EXCEPTION 'Zeiträume weichen ab'; END IF;
  FOR meter IN SELECT id FROM public.meters LOOP PERFORM public.check_split_meter(meter); END LOOP;
END;
$$;

-- From here on the old structure only answers questions. 22023 is what the old app shows
-- as a refused change. Deleting a meter still works and removes both structures.
CREATE FUNCTION public.refuse_old_model() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'Parity wurde umgestellt. Bitte die Seite neu laden.' USING ERRCODE = '22023';
END;
$$;
REVOKE ALL ON FUNCTION public.refuse_old_model() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER refuse_old_model BEFORE INSERT OR UPDATE ON public.contracts FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_old_model();
CREATE TRIGGER refuse_old_model BEFORE INSERT OR UPDATE ON public.rates FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_old_model();
-- Deleting a condition archives it first, so this also stops change_conditions('delete').
CREATE TRIGGER refuse_old_model BEFORE INSERT ON public.condition_revisions FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_old_model();
-- A later refill would overwrite what the new app has stored.
ALTER FUNCTION public.refill_split_model() RENAME TO refill_split_model_retired;
GRANT EXECUTE ON FUNCTION public.create_meter(uuid, jsonb), public.change_year_value(uuid, jsonb),
  public.save_billing_year(uuid, jsonb, jsonb), public.start_billing_year(uuid, jsonb) TO authenticated;

SELECT * FROM left_out;
COMMIT;
