-- What the crew is told about the unit card (2026-12-22): its map, its material
-- estimates, and the job totals on Units. Announcement rows only; no schema or
-- access change. The amounts themselves are kept in project_openings.unit_details.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-22-unit-card-map-materials',date '2026-12-22',array[0,1,2,3],'improvement',
  'See where a unit goes','Mira dónde va una unidad',
  'Open a unit’s details to see its place in the building. Green is done, yellow is started. Tap Materials for amounts.',
  'Abre los detalles de una unidad y ve su lugar. Verde: terminada. Amarillo: en curso. Toca Materiales para cantidades.',
  null),
 ('2026-12-22-job-material-totals',date '2026-12-22',array[1,2,3],'improvement',
  'Progress and materials for the whole job','Avance y materiales de toda la obra',
  'Open Units on a job and tap the line at the top. Tap “Sync materials estimate” to update the rough totals.',
  'Abre Units en una obra y toca la línea de arriba. “Sync materials estimate” actualiza los totales aproximados.',
  null)
on conflict (id) do nothing;
