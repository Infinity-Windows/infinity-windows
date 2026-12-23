-- What the crew is told about time off and importing units from drawings
-- (2026-12-21). One note per audience, so an installer is not told about
-- screens they do not have. Announcement rows only; no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-21-request-time-off',date '2026-12-23',array[0,1,2,3],'improvement',
  'Ask for time off in Forge','Pide días libres en Forge',
  'Open Schedule and pick your dates.',
  'Abre Horario y elige las fechas.',
  '/my-schedule'),
 ('2026-12-21-review-time-off',date '2026-12-23',array[2,3],'improvement',
  'Approve crew time off','Aprueba días libres del equipo',
  'Requests wait for you in Scheduling.',
  'Las solicitudes te esperan en Programación.',
  null),
 ('2026-12-21-import-units-from-drawings',date '2026-12-23',array[1,2,3],'improvement',
  'Import units and track progress','Importa unidades y ve el avance',
  'Open Units on a job to import from drawings, see what is done and estimate materials.',
  'Abre Units en una obra para importar desde los dibujos, ver el avance y estimar materiales.',
  null)
on conflict (id) do nothing;
