-- Terminated CPP members lose their login, along with any reps under them.
update members set status = 'disabled', session_version = session_version + 1, updated_at = now()
where role = 'member' and cpp_status = 'terminated' and status <> 'disabled';
update members r set status = 'disabled', session_version = r.session_version + 1, updated_at = now()
from members p where r.parent_member_id = p.id and r.role = 'rep' and p.cpp_status = 'terminated' and r.status <> 'disabled';
