-- What the crew is told about the map on the unit card. Announcement row only;
-- no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-22-unit-card-map-materials',date '2026-12-23',array[0,1,2,3],'improvement',
  'See where a unit goes','Mira dónde va una unidad',
  'Open a unit’s details to see it on the building map. Green is done, yellow is started.',
  'Abre los detalles de una unidad para verla en el mapa. Verde: terminada. Amarillo: en curso.',
  null)
on conflict (id) do nothing;
