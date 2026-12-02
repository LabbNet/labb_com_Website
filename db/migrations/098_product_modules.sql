-- Product modules: the Labb Station proposal's fixed "Featured product: UA:06B" page becomes {{product_modules}},
-- filled from the kits on each quote (UA cups, OR swabs, OraFlo: kits, prices and procedure card per series).
-- CPP members' quotes now use the Labb Station proposal too; their unsigned drafts switch to it.
do $$
declare pat text := '<!-- FEATURED PRODUCT -->.*?alt="UA:06B procedure card">\s*</div>';
begin
  update quote_templates set html = replace(regexp_replace(html, pat, '{{product_modules}}'), '<span>05</span>Featured product: UA:06B', '<span>05</span>Products in this quote'), updated_at = now()
  where html ~ pat;
  update sales_quotes set html = replace(regexp_replace(html, pat, '{{product_modules}}'), '<span>05</span>Featured product: UA:06B', '<span>05</span>Products in this quote'), updated_at = now()
  where html ~ pat and status in ('draft', 'sent', 'viewed');
  update sales_quotes q set html = t.html, template_id = t.id, updated_at = now()
  from quote_templates t
  where t.name = 'Labb Station proposal and quote' and t.active and q.member_id is not null and q.status = 'draft' and q.html not like '%{{product_modules}}%';
  -- Quote 1 carried the 23-panel twice (the CPP item and the quote item); drop the CPP copy if unsigned.
  delete from sales_quote_items i using sales_quotes q where q.id = i.quote_id and q.status in ('draft', 'sent', 'viewed') and i.sku = 'UA:23'
    and exists (select 1 from sales_quote_items j where j.quote_id = i.quote_id and j.sku = 'UA:23A');
  raise notice '[modules] templates with modules: %, member drafts on the proposal: %',
    (select count(*) from quote_templates where html like '%{{product_modules}}%'),
    (select count(*) from sales_quotes where member_id is not null and html like '%{{product_modules}}%');
end $$;
