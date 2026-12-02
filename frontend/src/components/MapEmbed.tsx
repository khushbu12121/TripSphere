// Map via OpenStreetMap's public embed (no API key). Falls back to the address when coordinates are missing.
import { MapPin } from "lucide-react";

export default function MapEmbed({ lat, lng, address, title }: { lat?: string | number | null; lng?: string | number | null; address: string; title: string }) {
  if (lat == null || lng == null) {
    return <div className="flex h-56 items-center gap-2 rounded-xl bg-mist p-5 text-sm text-ink-soft"><MapPin className="h-4 w-4" /> {address}</div>;
  }
  const la = Number(lat); const lo = Number(lng); const d = 0.012;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${lo - d}%2C${la - d}%2C${lo + d}%2C${la + d}&layer=mapnik&marker=${la}%2C${lo}`;
  return (
    <div>
      <iframe title={`Map showing ${title}`} src={src} className="h-64 w-full rounded-xl border border-line bg-mist" loading="lazy" />
      <p className="mt-2 flex items-start gap-1.5 text-sm text-ink-soft"><MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {address} · <a className="font-medium text-lagoon hover:underline" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${la}&mlon=${lo}#map=15/${la}/${lo}`}>Open larger map</a></p>
    </div>
  );
}
