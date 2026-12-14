export function MachaLogo({
  size = "md",
  animated = false,
}: {
  size?: "xs" | "sm" | "md" | "hero";
  animated?: boolean;
}) {
  return (
    <span
      className={`macha-logo-badge size-${size}${animated ? " animated" : ""}`}
      aria-hidden="true"
    >
      <img src="/macha-logo.png" alt="" draggable={false} />
    </span>
  );
}

export function TrioAccentBar() {
  return (
    <span className="trio-accent-bar" aria-hidden="true">
      <span className="trio-dot coral" />
      <span className="trio-dot cream" />
      <span className="trio-dot sky" />
      {/* Replaced green accent dot with indigo accent token */}
      <span className="trio-dot indigo" />
    </span>
  );
}

export function BrandLockup({
  subtitle = "ADMIN",
  size = "md",
}: {
  subtitle?: string;
  size?: "sm" | "md";
}) {
  return (
    <span className={`brand-lockup size-${size}`}>
      <MachaLogo size={size} />
      <span className="brand-copy">
        <span className="brand-name">Macha</span>
        <span className="brand-badge">{subtitle}</span>
      </span>
    </span>
  );
}
