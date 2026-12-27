type Kind = "plaque" | "vertical" | "emblem" | "wordmark";

/** Official logo kit artwork. Set one dimension only so the aspect ratio stays locked. */
export function Logo({ kind, className = "" }: { kind: Kind; className?: string }) {
  return (
    // Padding provides the 1X clear space around the mark.
    <span className="inline-flex shrink-0 items-center p-1">
      <img src={`/brand/${kind}-light.png`} alt="Blocklance" className={`${className} object-contain dark:hidden`} />
      <img src={`/brand/${kind}-dark.png`} alt="Blocklance" className={`${className} hidden object-contain dark:block`} />
    </span>
  );
}
