-- Dec 9 2:00 PM call with Anahi Valencia: James sent her this room directly, so the record matches what she has.
update lead_meetings g set room_url = 'https://meet.jit.si/Labb-AnahiValencia-Dec9'
from leads l where l.id = g.lead_id and lower(l.email) = 'txrx15@gmail.com' and g.status = 'booked'
  and g.starts_at = '2026-12-09T19:00:00Z';
