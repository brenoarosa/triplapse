import { type SVGProps, useId } from 'react';

const PLANE_PATH =
  'M0.00 -14.46 C1.53 -14.46 2.43 -11.98 2.43 -8.81 L2.43 -3.95 L13.11 2.37 C13.90 2.88 14.01 3.90 13.62 4.69 C13.22 5.37 12.43 5.48 11.58 5.14 L2.32 2.03 L1.98 8.02 L5.99 11.13 C6.44 11.47 6.44 12.32 6.10 12.77 C5.76 13.16 5.20 13.22 4.63 12.99 L0.62 11.58 C0.23 12.15 -0.23 12.15 -0.62 11.58 L-4.63 12.99 C-5.20 13.22 -5.76 13.16 -6.10 12.77 C-6.44 12.32 -6.44 11.47 -5.99 11.13 L-1.98 8.02 L-2.32 2.03 L-11.58 5.14 C-12.43 5.48 -13.22 5.37 -13.62 4.69 C-14.01 3.90 -13.90 2.88 -13.11 2.37 L-2.43 -3.95 L-2.43 -8.81 C-2.43 -11.98 -1.53 -14.46 0.00 -14.46 Z';

const TRAIL_MASK_PATH = 'M18.37 48.27 Q21.52 36.55 29.40 30.40';
const TRAIL_SWOOSH_PATH =
  'M18.37 48.27 Q21.96 37.12 30.23 31.46 A1.35 1.35 0 0 0 28.56 29.33 Q21.07 35.99 18.37 48.27 Z';

const COMPASS_RIM_PATH =
  'M7.00 39.00 A23 16 0 0 0 53.00 39.00 L53.00 42.90 A23 16 0 0 1 7.00 42.90 Z';

const ROSE_NORTH = 'M28.64 28.19 L32.83 36.66 L30.00 39.00 L26.63 37.03 Z';
const ROSE_EAST = 'M44.54 38.11 L33.37 40.97 L30.00 39.00 L32.83 36.66 Z';
const ROSE_SOUTH = 'M31.27 49.12 L27.17 41.34 L30.00 39.00 L33.37 40.97 Z';
const ROSE_WEST = 'M15.46 39.89 L26.63 37.03 L30.00 39.00 L27.17 41.34 Z';

export interface TriplapseLogoProps extends SVGProps<SVGSVGElement> {
  /**
   * - `mark`: Transparent glyph using `currentColor`, designed to sit inside the themed header badge.
   * - `badge`: Self-contained Warm Atlas rounded-square emblem matching `icon.svg` and `favicon.ico`.
   */
  variant?: 'mark' | 'badge';
}

/**
 * Custom Triplapse brand icon: a 3D-tilted baseline compass (matching the
 * map's perspective pitch) with an airplane arcing and crossing over it.
 */
export function TriplapseLogo({
  variant = 'mark',
  'aria-hidden': ariaHidden,
  'aria-label': ariaLabel,
  ...props
}: TriplapseLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `triplapse-bg-${uid}`;
  const discClipId = `triplapse-disc-${uid}`;
  const cutoutMaskId = `triplapse-cutout-${uid}`;

  const isBadge = variant === 'badge';
  const fg = isBadge ? '#ffffff' : 'currentColor';
  const resolvedAriaHidden = ariaHidden ?? (ariaLabel ? undefined : true);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden={resolvedAriaHidden}
      aria-label={ariaLabel}
      {...props}
    >
      <defs>
        {isBadge && (
          <linearGradient id={bgId} x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--accent, #c4532b)" />
            <stop offset="100%" stopColor="var(--accent-end, #d97736)" />
          </linearGradient>
        )}
        <clipPath id={discClipId}>
          <ellipse cx="30" cy="39" rx="21.4" ry="14.8" />
        </clipPath>
        <mask id={cutoutMaskId} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64">
          <rect x="0" y="0" width="64" height="64" fill="white" />
          <g transform="translate(40.4 21.8) rotate(52)">
            <path
              d={PLANE_PATH}
              fill="black"
              stroke="black"
              strokeWidth="4.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
          <path
            d={TRAIL_MASK_PATH}
            fill="none"
            stroke="black"
            strokeWidth="4.3"
            strokeLinecap="round"
          />
          <circle cx="18.37" cy="48.27" r="3.1" fill="black" />
        </mask>
      </defs>

      {isBadge && <rect x="0" y="0" width="64" height="64" rx="15" fill={`url(#${bgId})`} />}

      <g transform={isBadge ? 'translate(32 32) scale(0.91) translate(-32 -32)' : undefined}>
        <g mask={`url(#${cutoutMaskId})`}>
          <ellipse cx="30" cy="39" rx="23" ry="16" fill={fg} fillOpacity="0.09" />
          <g clipPath={`url(#${discClipId})`} opacity="0.15">
            <g transform="translate(39.2 31.0) scale(0.92 0.64) rotate(52)">
              <path d={PLANE_PATH} fill="#000000" />
            </g>
          </g>
          <path d={COMPASS_RIM_PATH} fill={fg} fillOpacity="0.32" />
          <ellipse cx="30" cy="39" rx="23" ry="16" stroke={fg} strokeWidth="3.4" />
          <line x1="28.05" y1="23.56" x2="28.38" y2="26.65" stroke={fg} strokeWidth="2.5" strokeLinecap="round" />
          <line x1="52.31" y1="37.65" x2="48.53" y2="37.92" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.8" />
          <line x1="31.95" y1="54.44" x2="31.62" y2="51.35" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.8" />
          <line x1="7.69" y1="40.35" x2="11.47" y2="40.08" stroke={fg} strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.8" />
          <path d={ROSE_NORTH} fill={fg} />
          <path d={ROSE_EAST} fill={fg} fillOpacity="0.62" />
          <path d={ROSE_SOUTH} fill={fg} fillOpacity="0.45" />
          <path d={ROSE_WEST} fill={fg} fillOpacity="0.62" />
        </g>

        <circle cx="18.37" cy="48.27" r="2.15" fill={fg} fillOpacity="0.96" />
        <path d={TRAIL_SWOOSH_PATH} fill={fg} fillOpacity="0.96" />

        <g transform="translate(40.4 21.8) rotate(52)">
          <path d={PLANE_PATH} fill={fg} />
        </g>
      </g>
    </svg>
  );
}
