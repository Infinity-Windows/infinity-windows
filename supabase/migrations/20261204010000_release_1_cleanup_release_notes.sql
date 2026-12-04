-- What the crew is told about the Release 1 clean-up (2026-12-04): the
-- Workday for supervisors and owners, the access changes in
-- 20261204000000_release_1_access_changes.sql, and what was removed.
-- One note per audience, so an installer is not told about office-only moves.
-- Announcement rows only; no schema or access change.
insert into public.app_release_notes
 (id,published_on,audience,kind,title_en,title_es,body_en,body_es,href)
values
 ('2026-12-04-workday-for-everyone',date '2026-12-04',array[2,3],'improvement',
  'Supervisors and owners now open on the Workday','Supervisores y dueños ahora abren en la Jornada',
  'You now land on the same Workday the crew uses: pick a job from the project list, clock in, and see its plans, scopes and upcoming work. Add contributors and Your saved units are gone from that screen. Bringing jobs and files in from Monday, the timecard and activity exports, and choosing the name the GC sees are now for supervisors and owners only.',
  'Ahora llegas a la misma Jornada que usa el equipo: elige una obra de la lista, marca entrada y mira sus planos, alcances y próximos trabajos. Agregar colaboradores y Tus unidades guardadas ya no están en esa pantalla. Traer obras y archivos desde Monday, las exportaciones de tarjetas de tiempo y de actividad, y elegir el nombre que ve el contratista general ahora son solo para supervisores y dueños.',
  null),
 ('2026-12-04-foreman-crew-time',date '2026-12-04',array[1,2,3],'improvement',
  'Foremen can clock their installers in and out','Los capataces pueden marcar la entrada y salida de sus instaladores',
  'On Team Timecards a foreman can now tick installers and clock them in or out together, after giving the toolbox talk. A foreman can also delete or restore a punch for an installer or for themselves, and set a job''s labor targets. Adding a unit the plans missed, adding or archiving a container, printing posters and turning off a bay are now a foreman''s job.',
  'En Tarjetas del equipo, un capataz ahora puede marcar instaladores y registrar su entrada o salida juntos, después de dar la charla de seguridad. También puede borrar o restaurar un registro de un instalador o propio, y fijar las metas de mano de obra de una obra. Agregar una unidad que no estaba en los planos, agregar o archivar un contenedor, imprimir carteles y apagar una bahía ahora le tocan al capataz.',
  null),
 ('2026-12-04-installer-access',date '2026-12-04',array[0,1,2,3],'improvement',
  'A few things moved, and Call for hands is gone','Algunas cosas cambiaron, y Pedir manos ya no está',
  'Anyone on the crew can now say a unit needs flashing or doesn''t, mark a site ready or not ready, and finalize a job''s material once it has all gone out. You can ask Forge AI to summarize a job and see your own hours on it. If you find a unit the plans missed, tell your foreman, who adds it. Call for hands, the Scan a unit button and the Maps Interactive tab have been removed.',
  'Cualquiera del equipo ahora puede indicar si una unidad necesita tapajuntas o no, marcar un sitio como listo o no listo, y finalizar el material de una obra cuando ya salió todo. Puedes pedirle a Forge AI un resumen de una obra y ver tus propias horas en ella. Si encuentras una unidad que no estaba en los planos, avísale a tu capataz, que la agrega. Pedir manos, el botón Escanear una unidad y la pestaña Maps Interactive se quitaron.',
  null)
on conflict(id) do nothing;
