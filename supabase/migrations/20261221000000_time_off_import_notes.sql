-- What the crew is told about time off and importing units from drawings
-- (2026-12-21). One note per audience, so an installer is not told about
-- screens they do not have. Announcement rows only; no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-21-request-time-off',date '2026-12-21',array[0,1,2,3],'improvement',
  'Ask for time off in Forge','Pide días libres en Forge',
  'Open My Schedule and choose your dates. Your supervisor approves vacation and other days off.',
  'Abre Mi horario y elige las fechas. Tu supervisor aprueba las vacaciones y otros días libres.',
  '/my-schedule'),
 ('2026-12-21-review-time-off',date '2026-12-21',array[2,3],'improvement',
  'Review crew time off','Revisa los días libres del equipo',
  'Crew requests now wait for you in Scheduling, where you can approve or decline them.',
  'Las solicitudes del equipo te esperan en Programación, donde puedes aprobarlas o rechazarlas.',
  null),
 ('2026-12-21-import-units-from-drawings',date '2026-12-21',array[1,2,3],'improvement',
  'Import units from drawings','Importa unidades desde los dibujos',
  'Open Units on a job to add units from the shop drawings and marked plan. Check them before you save.',
  'Abre Units en una obra para agregar unidades desde los dibujos y el plano marcado. Revísalas antes de guardar.',
  null)
on conflict (id) do nothing;
