-- Isolated smoke test. No accounts, orders or products are retained.
begin;
set constraints all deferred;
select set_config('pilot.branch',gen_random_uuid()::text,true),
       set_config('pilot.owner',gen_random_uuid()::text,true),
       set_config('pilot.clerk',gen_random_uuid()::text,true);
insert into xpress_stock.shops (id,name,mode,active)
 values (current_setting('pilot.branch')::uuid,'Test only','shared',true);
insert into xpress_stock.members (shop_id,staff_id,duty) values
 (current_setting('pilot.branch')::uuid,current_setting('pilot.owner')::uuid,'xpress'),
 (current_setting('pilot.branch')::uuid,current_setting('pilot.clerk')::uuid,'merchant');
insert into xpress_stock.items(shop_id,sku,product_id,variant,label,enabled)
 values (current_setting('pilot.branch')::uuid,'T1','sample-only','500 ml','Test only',true);
set local role authenticated;
do $test$
declare
  shop uuid := current_setting('pilot.branch')::uuid;
  line jsonb := '[{"sku":"T1","qty":1}]';
  reply jsonb;
begin
  perform set_config('request.jwt.claim.sub',current_setting('pilot.clerk'),true);
  perform public.xp_stock_move(shop,'count','C1','[{"sku":"T1","qty":1,"version":0}]');
  perform set_config('request.jwt.claim.sub',current_setting('pilot.owner'),true);
  reply:=public.xp_stock_move(shop,'hold','WEB1',line);
  if reply->>'state' is distinct from 'held' then raise exception 'Missing reservation'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('pilot.clerk'),true);
  begin
    perform public.xp_stock_move(shop,'sale','POS1',line);
    raise exception 'Unexpected second sale';
  exception when raise_exception then
    if sqlerrm<>'INSUFFICIENT_STOCK' then raise; end if;
  end;
  if public.xp_stock_read()#>>'{shops,0,items,0,held}' is distinct from '1' then raise exception 'Unmatched stock'; end if;
  perform set_config('request.jwt.claim.sub',current_setting('pilot.owner'),true);
  perform public.xp_stock_move(shop,'confirm','WEB1');
  reply:=public.xp_stock_move(shop,'confirm','WEB1');
  if reply->>'repeat' is distinct from 'true' or public.xp_stock_read()#>>'{shops,0,items,0,qty}' is distinct from '0'
     then raise exception 'Unexpected duplicate result'; end if;
end $test$;
select 'Held item blocked at counter, confirmed once' as result, public.xp_stock_read()#>>'{shops,0,items,0,qty}' as final_qty;
rollback;
