-- CPP members can set meeting hours, link their calendar and share a booking page (/schedule/<booking_slug>).
alter table members add column if not exists booking_slug text;
create unique index if not exists members_booking_slug_key on members (lower(booking_slug)) where booking_slug is not null;
