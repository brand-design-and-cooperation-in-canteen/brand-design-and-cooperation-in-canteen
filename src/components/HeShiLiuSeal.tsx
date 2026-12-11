import React from 'react';

interface HeShiLiuSealProps {
  className?: string;
  color?: string;
}

/**
 * Geometric SVG rendition of the official He Shi Liu ("何世榴")
 * 8-lobed Chinese garden window (海棠窗格) seal enclosing a stylized "榴" lattice mark,
 * directly modeled from the official brand PDF (P1 matte black / P2 crimson #EB1D25).
 */
export const HeShiLiuSeal: React.FC<HeShiLiuSealProps> = ({
  className = 'w-11 h-11',
  color = '#EB1D25',
}) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    {/* 8-lobed begonia window outer contour */}
    <path
      d="M21 6.5C25.5 4 38.5 4 43 6.5C47 8.8 50.5 11.5 53.5 14.5C56.5 17.5 58.2 21.5 58.5 26C59.5 30 59.5 34 58.5 38C58.2 42.5 56.5 46.5 53.5 49.5C50.5 52.5 47 55.2 43 57.5C38.5 60 25.5 60 21 57.5C17 55.2 13.5 52.5 10.5 49.5C7.5 46.5 5.8 42.5 5.5 38C4.5 34 4.5 30 5.5 26C5.8 21.5 7.5 17.5 10.5 14.5C13.5 11.5 17 8.8 21 6.5Z"
      stroke={color}
      strokeWidth="3.2"
      strokeLinejoin="round"
    />
    {/* Inner begonia hairline */}
    <rect
      x="14"
      y="14"
      width="36"
      height="36"
      rx="6"
      stroke={color}
      strokeWidth="1.8"
      strokeOpacity="0.88"
    />
    {/* Left radical 木 (vertical spine + horizontal cross + diagonal feet) */}
    <path
      d="M22.5 19V45M17.5 26.5H27.5M22.5 27L18 39M22.5 27L26.5 35"
      stroke={color}
      strokeWidth="2.4"
      strokeLinecap="square"
    />
    {/* Right radical 留 (upper 卯 strokes + lower 田 compartment lattice) */}
    <path
      d="M31.5 20V29.5H36.5M31.5 23.5H36M39.5 20.5H45.5V29H41.5M42 20.5V29"
      stroke={color}
      strokeWidth="2.1"
      strokeLinecap="square"
      strokeLinejoin="miter"
    />
    <rect
      x="31.5"
      y="33"
      width="14"
      height="11.5"
      stroke={color}
      strokeWidth="2.2"
    />
    <path
      d="M38.5 33V44.5M31.5 38.75H45.5"
      stroke={color}
      strokeWidth="1.9"
    />
  </svg>
);
