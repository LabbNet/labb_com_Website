-- Sequence emails go out on weekdays only (Eastern time). A send that lands on a Saturday or Sunday
-- moves to Monday at the same time of day.
create or replace function next_weekday(t timestamptz) returns timestamptz language sql stable as $$
  select case extract(isodow from t at time zone 'America/New_York')
    when 6 then t + interval '2 days'
    when 7 then t + interval '1 day'
    else t end
$$;
update sequence_sends set due_at = next_weekday(due_at) where status = 'queued';
update sequence_runs set start_at = next_weekday(start_at) where status = 'active' and start_at > now();
