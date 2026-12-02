-- "Ask an Expert" is now "Ask Labb", and the newsletter is "The Labb Report": update email sequence copy and drafts.
do $$
declare n int;
begin
  update sequence_steps set
    subject = regexp_replace(regexp_replace(subject, 'Ask (an|the) Experts?( AI)?', 'Ask Labb', 'gi'), '(the )?Labb newsletter', 'The Labb Report', 'gi'),
    preheader = regexp_replace(regexp_replace(coalesce(preheader, ''), 'Ask (an|the) Experts?( AI)?', 'Ask Labb', 'gi'), '(the )?Labb newsletter', 'The Labb Report', 'gi'),
    body = regexp_replace(regexp_replace(body, 'Ask (an|the) Experts?( AI)?', 'Ask Labb', 'gi'), '(the )?Labb newsletter', 'The Labb Report', 'gi')
  where subject ~* 'Ask (an|the) Expert|Labb newsletter' or coalesce(preheader, '') ~* 'Ask (an|the) Expert|Labb newsletter' or body ~* 'Ask (an|the) Expert|Labb newsletter';
  get diagnostics n = row_count;
  update email_campaigns set
    subject = regexp_replace(subject, 'Ask (an|the) Experts?( AI)?', 'Ask Labb', 'gi'),
    html = regexp_replace(regexp_replace(html, 'Ask (an|the) Experts?( AI)?', 'Ask Labb', 'gi'), '(the )?Labb newsletter', 'The Labb Report', 'gi')
  where status = 'draft' and (html ~* 'Ask (an|the) Expert|Labb newsletter' or subject ~* 'Ask (an|the) Expert');
  raise notice '[ask labb] % sequence emails updated', n;
end $$;
