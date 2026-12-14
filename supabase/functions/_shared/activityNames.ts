/**
 * The Workday's activity names in Spanish. One list, read by the Workday
 * screen, by the assistant (so it says "Revisar vano" where the screen does,
 * and knows that is RO checked) and by the transcriber's hint words. The
 * English name is the stored one everywhere; Spanish is only how it is shown
 * and heard. Pure: no Deno, no React.
 */
export const ACTIVITY_SPANISH: Record<string, string> = {
 "Operating machinery": "Operar maquinaria", "Waiting / blocked": "Espera / bloqueo", "Consulting / planning": "Consulta / planificación",
 "Setup": "Preparación", "Loading product": "Cargar material", "Travel": "Traslado", "Travel with product": "Traslado con material", "Unloading product": "Descargar material", "Hauling": "Acarreo", "Safety / game plan": "Seguridad y plan del día", "Pre-planning": "Planificación", "Cleanup": "Limpieza",
 "Staging": "Organizar material", "RO checked": "Revisar vano", "Flashing": "Impermeabilizar vano", "Setting frame": "Colocar marco", "Setting glass": "Colocar vidrio", "Rubber gaskets / sealing": "Empaques de hule / sellado", "Sealing": "Sellar", "QC / adjustments": "Revisión y ajustes", "Repairs": "Reparaciones", "RO framing": "Preparar vano", "Problem-solving": "Resolver problemas", "Cutting down / Building": "Recortar / armar",
 "Company delivery": "Entrega de la empresa", "Container unloading": "Descargar contenedor", "Warehouse work": "Trabajo en almacén", "Equipment / yard": "Equipo y patio", "Training": "Capacitación", "Other company work": "Otro trabajo de la empresa",
};

/** "RO checked = Revisar vano; …" for the names given, as the model reads it. */
export const spanishActivityLine = (names: readonly string[]) =>
  names.filter((name) => ACTIVITY_SPANISH[name]).map((name) => `${name} = ${ACTIVITY_SPANISH[name]}`).join("; ");
