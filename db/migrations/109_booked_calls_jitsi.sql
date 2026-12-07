-- Booked calls that were saved with no meeting link (Nov 24 - Dec 7, 2026) get their own Labb video room (Jitsi).
update lead_meetings
set room_url = 'https://meet.jit.si/Labb-' || substr(md5(random()::text || id::text || clock_timestamp()::text), 1, 12)
where status = 'booked' and ends_at > now() and coalesce(room_url, '') = '';
