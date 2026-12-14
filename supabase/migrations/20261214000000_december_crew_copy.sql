-- Corrections to the Dec 1 and Dec 4 feed. Preserve each device's dismissal
-- and each note's original audience. No change to Team Timecards access.
update public.app_release_notes
   set withdrawn_at = now()
 where id = '2026-12-04-foreman-crew-time' and withdrawn_at is null;

update public.app_release_notes as n
   set title_en = c.title_en, title_es = c.title_es,
       body_en = c.body_en, body_es = c.body_es
  from (values
    ('2026-12-04-installer-access',
     'Three tools removed', 'Se quitaron tres herramientas',
     'We removed Call for hands, the Scan a unit button and the Maps Interactive tab.',
     'Quitamos Pedir manos, el botón Escanear una unidad y la pestaña Maps Interactive.'),
    ('2026-12-04-workday-for-everyone',
     'My workday opens first', 'Forge se abre en Mi jornada',
     'Pick a job to see plans, crew notes and upcoming work.',
     'Elige una obra para ver los planos, las notas de la cuadrilla y las próximas tareas.'),
    ('2026-12-01-workday-plans-company-work',
     'Plans and crew notes', 'Planos y notas de la cuadrilla',
     'Open Plans to zoom in on drawings. Check Job scopes for notes and flagged units.',
     'Abre Planos para ampliar los dibujos. En Alcances de la obra puedes ver las notas y las unidades marcadas.'),
    ('2026-12-01-foreman-scopes-and-flags',
     'Flag a unit', 'Marca una unidad',
     'Tap the flag on a unit and add a note so the crew knows what to check.',
     'Toca la bandera de la unidad y escribe una nota para que la cuadrilla sepa qué revisar.'),
    ('2026-12-01-unit-sizes-from-own-plans',
     'Unit sizes corrected', 'Medidas de unidades corregidas',
     'If a unit has no recorded size, Forge now uses the plans for that job.',
     'Si una unidad no tiene medidas registradas, Forge ahora usa los planos de esa obra.')
  ) as c(id, title_en, title_es, body_en, body_es)
 where n.id = c.id and n.withdrawn_at is null
   and (n.title_en, n.title_es, n.body_en, n.body_es)
       is distinct from (c.title_en, c.title_es, c.body_en, c.body_es);
