import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Ellipsis, Mic, RotateCw, X } from "lucide-react";
import { micGuideEvent, micGuideMode, rememberMicGuide } from "../../lib/permissions/micGuide";
import "./micGuide.css";

export function MicGuide({ es }: { es: boolean }) {
  const [view, setView] = useState<"offer" | "open" | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const mode = micGuideMode();
  useEffect(() => {
    if (!mode) return;
    function handle(event: Event) {
      const action = (event as CustomEvent).detail;
      if (action === "dismiss") setView(null);
      if (action === "offer" || action === "open") {
        rememberMicGuide();
        setView(action);
      }
    }
    window.addEventListener(micGuideEvent, handle);
    return () => window.removeEventListener(micGuideEvent, handle);
  }, [mode]);
  useEffect(() => {
    if (view === "offer") {
      const timeout = window.setTimeout(() => setView(null), 15000);
      return () => window.clearTimeout(timeout);
    }
    if (view === "open") dialog.current?.showModal();
  }, [view]);
  if (!mode || !view) return null;
  const close = es ? "Cerrar" : "Close";
  if (view === "offer") return (
    <aside className="mic-tip" aria-live="polite">
      <button type="button" onClick={() => setView("open")}>
        <Mic size={18} aria-hidden />
        {es ? "¿Te pide permiso cada vez?" : "Keeps asking for mic access?"}
        <ChevronRight size={16} aria-hidden />
      </button>
      <button type="button" aria-label={close} onClick={() => setView(null)}><X size={18} /></button>
    </aside>
  );
  const home = mode === "home";
  const host = window.location.hostname === "dev.forgewd.com" ? "dev.forgewd.com" : "app.forgewd.com";
  const allow = es ? "Permitir" : "Allow";
  const mic = es ? "Micrófono" : "Microphone";
  return (
    <dialog ref={dialog} className="mic-guide" aria-labelledby="mic-guide-title" onClose={() => setView(null)}>
      <header>
        <span><Mic size={16} aria-hidden /> {home ? (es ? "Pantalla de inicio" : "Home Screen") : "Safari"}</span>
        <button type="button" aria-label={close} onClick={() => dialog.current?.close()}><X size={20} /></button>
      </header>
      <h2 id="mic-guide-title">{home
        ? (es ? "Usa el micrófono en Forge" : "Using the mic in Forge")
        : (es ? "Permite el micrófono solo en Forge" : "Allow the mic just for Forge")}</h2>
      {home && <p>{es
        ? "Toca Permitir si el iPhone te pide acceso. Puede volver a pedirlo al abrir la app de nuevo."
        : "Tap Allow if your iPhone asks. It may ask again after you reopen the app."}</p>}
      {home && <p>{es
        ? `Si prefieres usar Safari, abre ${host} en Safari. Estos pasos solo cambian Safari.`
        : `If you prefer Safari, open ${host} there. These steps only change Safari.`}</p>}
      <ol>
        <li>
          {es ? "Toca el menú junto a la dirección." : "Tap the page menu beside the address."}
          <div className="mic-example mic-address" aria-hidden="true">
            <span className="mic-target">
              <svg viewBox="0 0 24 24" width="23" height="23" fill="currentColor">
                <rect x="2" y="3" width="20" height="9" rx="2" />
                <path d="M3 16h18M3 20h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </span>
            <strong>{host}</strong><RotateCw size={17} />
          </div>
        </li>
        <li>
          {es ? "Busca Configuración del sitio web. Si no aparece, toca •••." : "Find Website Settings. If you don’t see it, tap •••."}
          <div className="mic-example" aria-hidden="true">
            <span className="mic-target"><Ellipsis size={21} /></span>
            <strong>{es ? "Menú de la página" : "Page Menu"}</strong>
            <Check size={20} color="#007aff" />
          </div>
        </li>
        <li>
          {es ? "En Micrófono, elige Permitir." : "Tap Microphone and choose Allow."}
          <div className="mic-example mic-choice" aria-hidden="true">
            <Mic size={19} /><strong>{mic}</strong>
            <span className="mic-target"><Check size={15} strokeWidth={3} />{allow}</span>
          </div>
        </li>
      </ol>
      <button className="button-like mic-done" type="button" onClick={() => dialog.current?.close()}>
        {es ? "Listo" : "Done"}
      </button>
    </dialog>
  );
}
