-- What the crew is told about the Workday changes of 2026-12-01: one note
-- for everyone, one for foremen and above (who add scopes, flag units and
-- rename plans). Announcement rows only; no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-01-workday-plans-company-work',date '2026-12-01',array[0,1,2,3],'improvement',
  'Plans, company work and job scopes on your Workday','Planos, trabajo de la empresa y alcances en Mi jornada',
  'Company work (warehouse, deliveries, training and more) now has its own buttons on your Workday, with no job to pick first. On a job, Plans opens the drawings full screen so you can zoom and move around, and Job scopes shows what your foreman wants the crew to know. Units you added or worked on stay on your list when you change activity, a flagged unit shows a flag, and you can undo "Activity Done" if you tapped it by mistake.',
  'El trabajo de la empresa (almacén, entregas, capacitación y más) ahora tiene sus propios botones en Mi jornada, sin elegir una obra primero. En una obra, Planos abre los dibujos a pantalla completa para acercar y moverte, y Alcances de la obra muestra lo que tu capataz quiere que la cuadrilla sepa. Las unidades que agregaste o trabajaste siguen en tu lista al cambiar de actividad, una unidad marcada muestra una bandera, y puedes deshacer "Actividad terminada" si la tocaste por error.',
  null),
 ('2026-12-01-foreman-scopes-and-flags',date '2026-12-01',array[1,2,3],'improvement',
  'Write job scopes and flag units','Escribe alcances y marca unidades',
  'On a job''s Workday, Job scopes lets you write standing notes for the whole crew, by typing or by voice; each person sees how many they have not read. In a unit''s details you can flag the unit with a reason, clear the flag, and reopen a unit that was completed by mistake. In Plans, the pencil gives a planset a name the crew will recognize.',
  'En Mi jornada de una obra, Alcances de la obra te permite escribir notas fijas para toda la cuadrilla, tecleando o por voz; cada persona ve cuántas no ha leído. En los detalles de una unidad puedes marcarla con un motivo, quitar la marca y reabrir una unidad completada por error. En Planos, el lápiz le da a un juego de planos un nombre que la cuadrilla reconozca.',
  null)
on conflict(id) do nothing;
