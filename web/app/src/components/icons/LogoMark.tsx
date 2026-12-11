import markSvg from '@/assets/logo-mark.svg?raw';

// Lynx's vector mark, recoloured via currentColor.
const markup = markSvg.replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');
const [, , vbW = 1, vbH = 1] = (/viewBox="([-\d.\s]+)"/.exec(markSvg)?.[1] ?? '0 0 1 1').trim().split(/\s+/).map(Number);

export function LogoMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{ display: 'inline-flex', width: size, height: (size * vbH) / vbW }}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}
