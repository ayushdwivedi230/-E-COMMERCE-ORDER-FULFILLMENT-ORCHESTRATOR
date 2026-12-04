import React from "react";

interface IllustrationProps {
  className?: string;
}

export const WarehouseHeroIllustration: React.FC<IllustrationProps> = ({
  className = "w-44 h-28",
}) => (
  <svg
    viewBox="0 0 220 130"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Background horizon grid */}
    <rect x="8" y="18" width="204" height="96" rx="12" fill="url(#heroPanel)" opacity="0.22" />
    {/* Warehouse building */}
    <path d="M26 54L74 28L122 54V104H26V54Z" fill="#1E3A8A" stroke="#60A5FA" strokeWidth="1.6" />
    <path d="M38 66H110V104H38V66Z" fill="#0F172A" />
    {/* Storage bays */}
    <rect x="44" y="72" width="18" height="14" rx="2" fill="#3B82F6" />
    <rect x="66" y="72" width="18" height="14" rx="2" fill="#0D9488" />
    <rect x="88" y="72" width="16" height="14" rx="2" fill="#6366F1" />
    <rect x="44" y="90" width="28" height="14" rx="2" fill="#1E293B" stroke="#475569" />
    <rect x="76" y="90" width="28" height="14" rx="2" fill="#1E293B" stroke="#475569" />
    {/* Conveyor & Parcel */}
    <path d="M116 94H196" stroke="#94A3B8" strokeWidth="3" strokeLinecap="round" strokeDasharray="5 4" />
    <rect x="134" y="68" width="28" height="24" rx="4" fill="#F59E0B" stroke="#FDE68A" strokeWidth="1.4" />
    <path d="M134 78H162" stroke="#92400E" strokeWidth="1.4" />
    {/* Delivery Van silhouette */}
    <rect x="168" y="64" width="32" height="24" rx="4" fill="#10B981" />
    <path d="M200 72H210L214 80V88H200V72Z" fill="#059669" />
    <circle cx="177" cy="90" r="4.5" fill="#E2E8F0" stroke="#0F172A" strokeWidth="1.5" />
    <circle cx="204" cy="90" r="4.5" fill="#E2E8F0" stroke="#0F172A" strokeWidth="1.5" />
    {/* Telemetry pulses */}
    <circle cx="74" cy="28" r="4" fill="#38BDF8" />
    <defs>
      <linearGradient id="heroPanel" x1="8" y1="18" x2="212" y2="114" gradientUnits="userSpaceOnUse">
        <stop stopColor="#60A5FA" />
        <stop offset="1" stopColor="#2DD4BF" />
      </linearGradient>
    </defs>
  </svg>
);

export const DeliveryTruckIllustration: React.FC<IllustrationProps> = ({
  className = "w-24 h-16",
}) => (
  <svg viewBox="0 0 120 72" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <rect x="10" y="18" width="66" height="36" rx="5" fill="#EFF6FF" stroke="#2563EB" strokeWidth="1.8" />
    <path d="M76 26H98L108 39V54H76V26Z" fill="#DBEAFE" stroke="#2563EB" strokeWidth="1.8" />
    <path d="M82 31H95L101 39H82V31Z" fill="#FFFFFF" />
    <rect x="22" y="28" width="22" height="16" rx="3" fill="#0D9488" opacity="0.2" />
    <path d="M27 36L32 41L41 31" stroke="#059669" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="32" cy="56" r="7" fill="#0F172A" stroke="#FFFFFF" strokeWidth="2" />
    <circle cx="92" cy="56" r="7" fill="#0F172A" stroke="#FFFFFF" strokeWidth="2" />
  </svg>
);

export const InventoryShelvesIllustration: React.FC<IllustrationProps> = ({
  className = "w-24 h-16",
}) => (
  <svg viewBox="0 0 120 76" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <rect x="14" y="10" width="92" height="56" rx="6" fill="#F8FAFC" stroke="#CBD5E1" strokeWidth="1.5" />
    <line x1="20" y1="30" x2="100" y2="30" stroke="#94A3B8" strokeWidth="2" />
    <line x1="20" y1="50" x2="100" y2="50" stroke="#94A3B8" strokeWidth="2" />
    <rect x="24" y="16" width="18" height="12" rx="2" fill="#2563EB" opacity="0.85" />
    <rect x="46" y="16" width="22" height="12" rx="2" fill="#0D9488" opacity="0.85" />
    <rect x="72" y="16" width="20" height="12" rx="2" fill="#4F46E5" opacity="0.85" />
    <rect x="24" y="36" width="24" height="12" rx="2" fill="#F59E0B" opacity="0.85" />
    <rect x="52" y="36" width="18" height="12" rx="2" fill="#10B981" opacity="0.85" />
    <rect x="74" y="36" width="18" height="12" rx="2" fill="#94A3B8" opacity="0.45" />
  </svg>
);

export const FraudProtectionIllustration: React.FC<IllustrationProps> = ({
  className = "w-20 h-20",
}) => (
  <svg viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <path
      d="M44 10L72 20V42C72 58.5 59.8 72.6 44 77C28.2 72.6 16 58.5 16 42V20L44 10Z"
      fill="#FFFBEB"
      stroke="#D97706"
      strokeWidth="2"
    />
    <path
      d="M44 18L64 25V41C64 53.5 55.2 64.4 44 68C32.8 64.4 24 53.5 24 41V25L44 18Z"
      fill="#FEF3C7"
    />
    <path d="M35 43L41 49L54 35" stroke="#B45309" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const EmptyParcelIllustration: React.FC<IllustrationProps> = ({
  className = "w-20 h-20",
}) => (
  <svg viewBox="0 0 88 88" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <path d="M18 32L44 18L70 32V60L44 74L18 60V32Z" fill="#EFF6FF" stroke="#3B82F6" strokeWidth="1.8" />
    <path d="M18 32L44 46L70 32" stroke="#2563EB" strokeWidth="1.8" />
    <line x1="44" y1="46" x2="44" y2="74" stroke="#2563EB" strokeWidth="1.8" />
    <circle cx="66" cy="24" r="9" fill="#FFFFFF" stroke="#94A3B8" strokeWidth="1.5" />
    <path d="M62 24H70" stroke="#64748B" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const OrderConfirmedIllustration: React.FC<IllustrationProps> = ({
  className = "w-16 h-16",
}) => (
  <svg viewBox="0 0 72 72" fill="none" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
    <circle cx="36" cy="36" r="28" fill="#ECFDF5" stroke="#059669" strokeWidth="2" />
    <circle cx="36" cy="36" r="20" fill="#D1FAE5" />
    <path d="M26 36L33 43L47 29" stroke="#047857" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const CategoryProductIllustration: React.FC<{
  category?: string;
  className?: string;
}> = ({ category, className = "w-12 h-12" }) => {
  const norm = (category || "").toLowerCase();
  if (norm.includes("display") || norm.includes("monitor")) {
    return (
      <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
        <rect x="6" y="10" width="44" height="28" rx="4" fill="#EEF2FF" stroke="#4F46E5" strokeWidth="1.8" />
        <rect x="11" y="15" width="34" height="18" rx="2" fill="#C7D2FE" />
        <path d="M23 38V44H33V38M18 44H38" stroke="#4F46E5" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (norm.includes("audio") || norm.includes("headphone")) {
    return (
      <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
        <path d="M14 31V27C14 19.3 20.3 13 28 13C35.7 13 42 19.3 42 27V31" stroke="#7C3AED" strokeWidth="2.2" strokeLinecap="round" />
        <rect x="10" y="28" width="8" height="14" rx="4" fill="#EDE9FE" stroke="#7C3AED" strokeWidth="1.8" />
        <rect x="38" y="28" width="8" height="14" rx="4" fill="#EDE9FE" stroke="#7C3AED" strokeWidth="1.8" />
      </svg>
    );
  }
  if (norm.includes("accessor") || norm.includes("hub")) {
    return (
      <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
        <rect x="10" y="20" width="36" height="16" rx="4" fill="#ECFDF5" stroke="#0D9488" strokeWidth="1.8" />
        <rect x="16" y="25" width="6" height="6" rx="1" fill="#0D9488" />
        <rect x="25" y="25" width="6" height="6" rx="1" fill="#0D9488" />
        <rect x="34" y="25" width="6" height="6" rx="1" fill="#0D9488" />
      </svg>
    );
  }
  // Default Peripherals / Keyboard / Computing
  return (
    <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
      <rect x="8" y="16" width="40" height="24" rx="4" fill="#EFF6FF" stroke="#2563EB" strokeWidth="1.8" />
      <rect x="13" y="21" width="5" height="4" rx="1" fill="#3B82F6" />
      <rect x="20" y="21" width="5" height="4" rx="1" fill="#3B82F6" />
      <rect x="27" y="21" width="5" height="4" rx="1" fill="#3B82F6" />
      <rect x="34" y="21" width="9" height="4" rx="1" fill="#3B82F6" />
      <rect x="16" y="29" width="24" height="4" rx="1" fill="#1D4ED8" />
    </svg>
  );
};
