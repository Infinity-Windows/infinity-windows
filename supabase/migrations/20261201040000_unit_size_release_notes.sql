-- What the crew is told about unit sizes coming from the unit's own plans
-- (2026-12-01): the unit page and map card stopped showing a size borrowed
-- from another job's window with the same mark number.
-- Announcement rows only; no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-01-unit-sizes-from-own-plans',date '2026-12-01',array[0,1,2,3],'fix',
  'Unit sizes come from this job''s plans','Las medidas de cada unidad salen de los planos de esta obra',
  'The unit page and the map card now show the size recorded for the unit, or else the size on this job''s plans. Some units were showing the size of a window from another job with the same number. When a unit has its own recorded size, the rough opening check and service visits use it too.',
  'La página de la unidad y la tarjeta del mapa ahora muestran la medida registrada para la unidad o, si no hay, la de los planos de esta obra. Algunas unidades mostraban la medida de una ventana de otra obra con el mismo número. Cuando una unidad tiene su propia medida registrada, la revisión del vano de obra y las visitas de servicio también la usan.',
  null)
on conflict(id) do nothing;
