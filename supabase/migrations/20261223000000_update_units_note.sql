-- What supervisors are told about updating units from drawings. Announcement
-- row only; no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-23-update-units-from-drawings',date '2026-12-23',array[2,3],'improvement',
  'Update units from drawings','Actualiza unidades desde los planos',
  'Import drawings again to add missing slants and corners. Place leftover units from the plan sheet.',
  'Importa los planos otra vez para agregar inclinaciones y esquinas. Coloca unidades en la hoja del plano.',
  null)
on conflict (id) do nothing;
