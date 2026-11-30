-- Sequence emails go out at 1 PM Eastern on weekdays. send_slot(t): 1 PM Eastern on t's calendar day,
-- moved to the next weekday when that day is a weekend or its 1 PM has already passed.
create or replace function send_slot(t timestamptz) returns timestamptz language plpgsql stable as $$
declare
  d date := (t at time zone 'America/New_York')::date;
  s timestamptz;
begin
  loop
    s := (d + time '13:00') at time zone 'America/New_York';
    exit when extract(isodow from d) < 6 and s >= now() - interval '1 minute';
    d := d + 1;
  end loop;
  return s;
end $$;
update sequence_sends set due_at = send_slot(due_at) where status = 'queued';
