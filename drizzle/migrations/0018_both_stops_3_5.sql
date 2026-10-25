update public.strategies s
set params = jsonb_set(s.params, '{rules}', (
  select jsonb_agg(
    case when s.id in ('affa77c3-53de-4894-9fca-6e06de39460e','49476c47-4547-4522-82c4-6626f2ac6598')
      then r || jsonb_build_object('stop_loss_pct', 3.5, 'trailing_stop_pct', 3.5)
      else r
        || case when coalesce((r->>'stop_loss_pct')::numeric,0) > 0 then '{}'::jsonb else jsonb_build_object('stop_loss_pct', 3.5) end
        || case when coalesce((r->>'trailing_stop_pct')::numeric,0) > 0 then '{}'::jsonb else jsonb_build_object('trailing_stop_pct', 3.5) end
    end order by ord)
  from jsonb_array_elements(s.params->'rules') with ordinality as e(r, ord)))
where s.kind = 'reentry' and jsonb_typeof(s.params->'rules') = 'array' and jsonb_array_length(s.params->'rules') > 0;
