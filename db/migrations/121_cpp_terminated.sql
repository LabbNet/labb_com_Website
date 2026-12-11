-- CPP members can be terminated: their record stays, CPP access ends (CPP features require cpp_status = 'active').
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'members'::regclass and conname = 'members_cpp_status_check' loop
    execute 'alter table members drop constraint ' || quote_ident(c.conname);
  end loop;
end $$;
alter table members add constraint members_cpp_status_check check (cpp_status in ('prospect', 'active', 'inactive', 'terminated'));
alter table members add column if not exists cpp_terminated_at timestamptz;
