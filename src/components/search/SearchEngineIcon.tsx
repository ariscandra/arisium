import type { SearchEngineId } from '@/lib/types';

export interface SearchEngineIconProps {
  engine: SearchEngineId;
  size?: number;
  className?: string;
}

/**
 * Self-hosted inline 16x16 SVG glyphs to keep img-src 'self' strict
 * with zero external favicon network requests.
 */
export function SearchEngineIcon({
  engine,
  size = 16,
  className,
}: SearchEngineIconProps) {
  switch (engine) {
    case 'duckduckgo':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <circle cx="8" cy="8" r="7" fill="#DE5833" />
          <path
            d="M8 3.2c-1.9 0-3.1 1.4-3.1 3.3 0 .9.3 1.8.8 2.4-.2.8-.7 1.6-1.2 2.2 1.2.4 2.5.4 3.5.1.8-.3 1.5-.8 1.9-1.5.7.1 1.6-.2 2.1-.9-.7-.2-1.3-.3-1.8-.2-.1-1.3-.3-2.5-.6-3.4C9.2 3.8 8.7 3.2 8 3.2Z"
            fill="#FFFFFF"
          />
          <path
            d="M9.7 7.4c.7-.1 1.6 0 2.3.4-.5.6-1.3.9-2.2.7-.2-.3-.2-.7-.1-1.1Z"
            fill="#F5B841"
          />
          <circle cx="7.4" cy="6.1" r="0.7" fill="#1F2937" />
        </svg>
      );
    case 'google':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M14.2 8.2c0-.5 0-.9-.1-1.3H8v2.5h3.5c-.2.9-.7 1.7-1.5 2.2v1.8h2.4c1.4-1.3 1.8-3.1 1.8-5.2Z"
            fill="#4285F4"
          />
          <path
            d="M8 14.5c1.7 0 3.2-.6 4.4-1.6l-2.4-1.8c-.6.4-1.2.7-2 .7-1.6 0-3-1.1-3.5-2.6H2v1.8c1.2 2.1 3.4 3.5 6 3.5Z"
            fill="#34A853"
          />
          <path
            d="M4.5 9.2c-.1-.4-.2-.8-.2-1.2s.1-.8.2-1.2V5H2C1.5 5.9 1.3 6.9 1.3 8s.2 2.1.7 3l2.5-1.8Z"
            fill="#FBBC05"
          />
          <path
            d="M8 4.2c1 0 1.8.3 2.4.9l1.8-1.8C11.2 2.2 9.7 1.5 8 1.5 5.4 1.5 3.2 2.9 2 5l2.5 1.8C5 5.3 6.4 4.2 8 4.2Z"
            fill="#EA4335"
          />
        </svg>
      );
    case 'brave':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <path
            d="M8 1.4 3.2 3.3l-.9 3.6 1.5 4.4L8 14.6l4.2-3.3 1.5-4.4-.9-3.6L8 1.4Z"
            fill="#FB542B"
          />
          <path
            d="M8 3.2 5.4 4.4l-.4 2.1 1.1 2.2L8 10.6l1.9-1.9L11 6.5l-.4-2.1L8 3.2Z"
            fill="#FFFFFF"
          />
          <path
            d="M6.4 6.1 7.6 6.7l-.5.9-.7-1.5Zm3.2 0L8.4 6.7l.5.9.7-1.5Z"
            fill="#FB542B"
          />
          <path d="M7.3 8.8h1.4L8 9.9l-.7-1.1Z" fill="#FB542B" />
        </svg>
      );
    case 'ecosia':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <circle cx="8" cy="8" r="7" fill="#3B873E" />
          <path
            d="M8 12.6V9.2m0 0C6.4 9.2 5.1 7.9 5.1 6.1c0-1.6 1.3-2.9 2.9-2.9 1.6 0 2.9 1.3 2.9 2.9 0 1.8-1.3 3.1-2.9 3.1Z"
            stroke="#FFFFFF"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M5.6 12.6h4.8"
            stroke="#FFFFFF"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'custom':
    default:
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
          className={className}
        >
          <circle
            cx="8"
            cy="8"
            r="6.25"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <ellipse
            cx="8"
            cy="8"
            rx="2.6"
            ry="6.25"
            stroke="currentColor"
            strokeWidth="1.2"
          />
          <path
            d="M2.2 8h11.6"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      );
  }
}
