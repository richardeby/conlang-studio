import type { ReactNode, SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement> & { size?: number }

function icon(props: IconProps, children: ReactNode) {
  const { size = 16, ...rest } = props
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

export const Plus = (p: IconProps) => icon(p, <path d="M12 5v14M5 12h14" />)
export const Close = (p: IconProps) => icon(p, <path d="M6 6l12 12M18 6 6 18" />)
export const Pen = (p: IconProps) =>
  icon(p, <><path d="M4 20l4.5-1L19 8.5a2.1 2.1 0 0 0-3-3L5.5 16 4 20z" /><path d="M14.5 6.5l3 3" /></>)
export const Trash = (p: IconProps) =>
  icon(p, <><path d="M4 7h16" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /><path d="M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12" /></>)
export const Upload = (p: IconProps) =>
  icon(p, <><path d="M12 16V4" /><path d="M7 9l5-5 5 5" /><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>)
export const Download = (p: IconProps) =>
  icon(p, <><path d="M12 4v12" /><path d="M7 11l5 5 5-5" /><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></>)
/** Export font: a capital A on a baseline. */
export const FontType = (p: IconProps) => icon(p, <><path d="M6 18 12 5l6 13" /><path d="M8.6 13h6.8" /><path d="M4 21h16" /></>)
export const Image = (p: IconProps) =>
  icon(p, <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="M21 15l-5-5L6 20" /></>)
export const Check = (p: IconProps) => icon(p, <path d="M5 12.5l4.5 4.5L19 7" />)
export const Undo = (p: IconProps) =>
  icon(p, <><path d="M9 7L4 12l5 5" /><path d="M4 12h10a6 6 0 0 1 0 12" /></>)
export const UndoArrow = (p: IconProps) =>
  icon(p, <><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>)
export const RedoArrow = (p: IconProps) =>
  icon(p, <><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></>)
export const LineTool = (p: IconProps) =>
  icon(p, <><path d="M6 18L18 6" /><circle cx="5" cy="19" r="1.7" /><circle cx="19" cy="5" r="1.7" /></>)
export const Shapes = (p: IconProps) =>
  icon(p, <><circle cx="8.5" cy="8.5" r="4.5" /><rect x="11" y="11" width="9" height="9" rx="1.2" /></>)
export const Nodes = (p: IconProps) =>
  icon(p, <><path d="M5 18C8 8 13 6 19 6" /><rect x="3.2" y="16.2" width="3.6" height="3.6" rx=".7" /><rect x="17.2" y="4.2" width="3.6" height="3.6" rx=".7" /><path d="M12 11l7 3-3 1.2-1.2 3z" /></>)
export const SelectBox = (p: IconProps) =>
  icon(p, <><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" /><path d="M10 10l8 3-3.4 1.2L13 18z" /></>)
export const Copy = (p: IconProps) =>
  icon(p, <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>)
export const More = (p: IconProps) =>
  icon(p, <><circle cx="6" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="18" cy="12" r="1.3" /></>)
export const Eraser = (p: IconProps) =>
  icon(p, <><path d="M4.5 15.5l7-7a2 2 0 0 1 3 0l3 3a2 2 0 0 1 0 3l-4 4H8z" /><path d="M9 20h11" /></>)
/** About (the public copy's About, privacy and data panel): an i in a circle. */
export const Info = (p: IconProps) =>
  icon(p, <><circle cx="12" cy="12" r="9" /><path d="M12 11v6" /><path d="M12 7.6v.2" /></>)
/** Help (the public copy's Help panel): a question mark in a circle, drawn like Info. */
export const Help = (p: IconProps) =>
  icon(p, <><circle cx="12" cy="12" r="9" /><path d="M9.6 9.6a2.4 2.4 0 1 1 3.5 2.13c-.66.34-1.1.93-1.1 1.67v.4" /><path d="M12 16.6v.2" /></>)
export const Layers = (p: IconProps) =>
  icon(p, <><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /><path d="M3 17.5l9 5 9-5" /></>)
