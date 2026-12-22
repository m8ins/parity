-- One JSON document for compare.test.ts. Contains household data: keep it out of the repository.
SELECT json_build_object(
  'meters', (SELECT json_agg(t ORDER BY name) FROM public.meters t), 'readings', (SELECT json_agg(t) FROM public.readings t),
  'contracts', (SELECT json_agg(t) FROM public.contracts t), 'rates', (SELECT json_agg(t) FROM public.rates t),
  'supply_contracts', (SELECT json_agg(t) FROM public.supply_contracts t), 'contract_prices', (SELECT json_agg(t) FROM public.contract_prices t),
  'billing_years', (SELECT json_agg(t) FROM public.billing_years t), 'year_payments', (SELECT json_agg(t) FROM public.year_payments t),
  'year_gas_factors', (SELECT json_agg(t) FROM public.year_gas_factors t));
