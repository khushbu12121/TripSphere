import { Logo } from "./SiteHeader";
import { SmartImage } from "./ui";

export default function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center py-10">
          <h1 className="text-4xl font-bold">{title}</h1>
          <p className="mt-2 text-ink-soft">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </div>
      </div>
      <div className="relative hidden lg:block">
        <SmartImage src="https://images.unsplash.com/photo-1477587458883-47145ed94245?auto=format&fit=crop&w=1600&q=80" alt="Hawa Mahal, Jaipur" className="absolute inset-0 h-full w-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-lagoon-deep/80 to-transparent" />
        <p className="absolute bottom-10 left-10 max-w-sm font-display text-3xl font-semibold leading-tight text-white">From palace suites in Jaipur to villas over the Ayung river.</p>
      </div>
    </div>
  );
}
