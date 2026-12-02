-- UA:16C was missing from pricing. The quote price list called it "UA:16A" (no such kit), there was no CPP price
-- item for it, and several quote kits weren't linked to their CPP item, so CPP members' quotes started them at $0
-- and hid them.

-- 1. Quote price list: UA:16A -> UA:16C (prices kept), and in quotes not yet signed.
update quote_price_items set sku = 'UA:16C', name = replace(name, 'UA:16A', 'UA:16C'), updated_at = now() where sku = 'UA:16A';
update sales_quote_items i set sku = 'UA:16C', name = replace(i.name, 'UA:16A', 'UA:16C')
from sales_quotes q where q.id = i.quote_id and i.sku = 'UA:16A' and q.status in ('draft', 'sent', 'viewed');
update quote_templates set html = replace(html, 'UA:16A', 'UA:16C'), updated_at = now() where html like '%UA:16A%';
update sales_quotes set html = replace(html, 'UA:16A', 'UA:16C'), updated_at = now() where html like '%UA:16A%' and status in ('draft', 'sent', 'viewed');

-- 2. CPP pricing: add the UA:16C cup after the 15-panel. Prices blank until Labb enters them (shows "Contact Labb").
insert into cpp_price_items (category, name, sku, description, unit, sort, active)
select 'rapid-kits', 'Labb® Digital Rapid Urine Cups - 16-panel w/SVT', 'UA:16C', null, '25/Box',
  coalesce((select sort from cpp_price_items where sku = 'UA:15A' order by id limit 1), 100) + 1, true
where not exists (select 1 from cpp_price_items where upper(replace(sku, ':', '')) in ('UA16C', 'UA16'));

-- 3. Link quote kits to their CPP item so members' quotes start at the CPP MSRP and show their cost.
update quote_price_items q set cpp_item_id = c.id from cpp_price_items c
where q.cpp_item_id is null and c.active and (
  (q.sku = 'UA:16C' and c.sku = 'UA:16C') or (q.sku = 'UA:18C' and c.sku in ('UA:18', 'UA:18C')) or
  (q.sku = 'UA:23A' and c.sku in ('UA:23', 'UA:23A')) or (q.sku = 'OR:06A' and c.sku in ('OR:6A', 'OR:06A')) or
  (q.sku = 'OR:12A' and c.sku = 'OR:12A'));

-- 4. Report any 23-panel listed more than once (price lists, and lines on each quote).
do $$ declare r record; begin
  for r in select 'cpp' as src, string_agg(id || ':' || coalesce(sku, '') || ':' || active, ', ') as rows from cpp_price_items where name ~* '23' or sku ~* '23' having count(*) > 1
    union all select 'quote list', string_agg(id || ':' || coalesce(sku, '') || ':' || active, ', ') from quote_price_items where name ~* '23.?panel' or sku ~* '23' having count(*) > 1
    union all select 'quote ' || quote_id, string_agg(id || ':' || coalesce(sku, '') || ':' || excluded, ', ') from sales_quote_items where name ~* '23.?panel' or sku ~* '23' group by quote_id having count(*) > 1
  loop raise notice '[ua16c] 23-panel more than once in %: %', r.src, r.rows; end loop;
  raise notice '[ua16c] done; quote kits linked: %', (select count(*) from quote_price_items where category = 'rapid-kits' and cpp_item_id is not null);
end $$;
