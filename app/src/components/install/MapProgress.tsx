import { useEffect, useState } from "react";
import type { MapProgress as Progress } from "../../pages/install/mapRun";
import "./mapProgress.css";

/** What the map build is doing now, how far along it is, and a clock that shows it is still going. */
export function MapProgress({ label, progress }: { label: string; progress?: Progress }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = progress ? Math.max(0, Math.floor((now - progress.since) / 1000)) : 0;
  const counted = progress?.total ? `${progress.done ?? 0} of ${progress.total}` : "";
  return <div className="map-progress">
    <span role="status">{label}{counted && ` ${counted}`}</span>
    <small aria-hidden="true">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</small>
    <progress aria-label={label} {...(progress?.total ? { value: progress.done ?? 0, max: progress.total } : {})} />
  </div>;
}
