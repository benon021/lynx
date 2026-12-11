import type { HTMLAttributes, ReactNode } from 'react';

interface LiquidGlassProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  borderRadius?: number;
  light?: boolean;
}

/**
 * Reusable iOS 26 "Liquid Glass" surface container with diagonal refraction,
 * top light-catch strip, and directional specular rim.
 */
export function LiquidGlass({
  children,
  borderRadius = 24,
  light = false,
  className = '',
  style,
  ...rest
}: LiquidGlassProps) {
  return (
    <div
      {...rest}
      className={`relative overflow-hidden ${className}`}
      style={{
        borderRadius,
        backgroundColor: light ? 'rgba(255, 255, 255, 0.55)' : 'rgba(14, 14, 20, 0.36)',
        backdropFilter: 'blur(40px) saturate(180%)',
        WebkitBackdropFilter: 'blur(40px) saturate(180%)',
        border: light ? '1px solid rgba(0, 0, 0, 0.06)' : '1px solid rgba(255, 255, 255, 0.08)',
        borderTop: light ? '1px solid rgba(255, 255, 255, 0.85)' : '1px solid rgba(255, 255, 255, 0.24)',
        borderLeft: light ? '0.8px solid rgba(255, 255, 255, 0.55)' : '0.8px solid rgba(255, 255, 255, 0.12)',
        boxShadow: light
          ? '0 4px 12px rgba(0, 0, 0, 0.08)'
          : '0 10px 28px rgba(0, 0, 0, 0.38)',
        ...style,
      }}
    >
      {/* Diagonal refraction gradient */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: light
            ? 'linear-gradient(135deg, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0.42) 50%, rgba(245,245,250,0.56) 100%)'
            : 'linear-gradient(135deg, rgba(255,255,255,0.14) 0%, rgba(18,18,24,0.48) 50%, rgba(10,10,14,0.62) 100%)',
        }}
      />
      {/* Top 22px curved light-catch strip */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[22px]"
        style={{
          background: light
            ? 'linear-gradient(180deg, rgba(255,255,255,0.65) 0%, transparent 100%)'
            : 'linear-gradient(180deg, rgba(255,255,255,0.18) 0%, transparent 100%)',
        }}
      />
      <div className="relative z-1 h-full w-full">{children}</div>
    </div>
  );
}
