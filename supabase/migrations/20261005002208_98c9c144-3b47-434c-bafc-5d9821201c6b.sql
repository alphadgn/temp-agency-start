UPDATE public.strategies
SET name = CASE params->>'preset'
  WHEN 'balanced' THEN 'Value entry: wider net'
  WHEN 'cautious' THEN 'Value entry: high conviction'
  WHEN 'aggressive' THEN 'Value entry: frequent'
  ELSE name
END
WHERE source = 'house'
  AND params->>'preset' IN ('balanced', 'cautious', 'aggressive');