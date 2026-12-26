import type { ReactNode, SVGProps } from 'react';
import { TEAM_COLOURS, type TeamColourKey, type TeamIconKey } from '../../../shared/src/constants';
import type { ProductCategory } from '../../../shared/src/index';

const icons: Record<TeamIconKey, ReactNode> = {
  santa: <><path d="M14 25 24 8q16-6 23 16H14Z"/><path d="M13 26h34v7H13z" fill="var(--show-ivory,#FFF6E5)"/><circle cx="48" cy="20" r="5"/><path d="M17 34q15 24 30 0v12q-15 17-30 0Z" fill="var(--show-ivory,#FFF6E5)"/><path d="M25 35h2m10 0h2m-12 7q5 4 10 0" stroke="#151515"/></>,
  tree: <><path d="m32 5 13 18h-6l13 17h-8l12 15H8l12-15h-8l13-17h-6Z"/><path d="M28 55h8v7h-8z"/><path d="m23 26 17 4m-23 13 27 4" stroke="#FFF6E5"/></>,
  snowman: <><circle cx="32" cy="42" r="17"/><circle cx="32" cy="20" r="11"/><path d="M21 13h22M25 12V4h14v8m-23 29L5 28m43 13 11-13" fill="none"/><path d="m31 20 10 3-10 2" fill="#FFF6E5"/><path d="M24 31h16m-8 7v2m0 7v2" stroke="#151515"/></>,
  reindeer: <><path d="m20 24-6-9V5m0 10L6 9m38 15 6-9V5m0 10 8-6" fill="none"/><path d="M17 25q15-9 30 0l-4 25q-11 12-22 0Z"/><path d="m17 28-10-5 3 12 9 2m28-9 10-5-3 12-9 2"/><circle cx="32" cy="46" r="6" fill="#FFF6E5"/><path d="M25 34h1m12 0h1" stroke="#151515"/></>,
  gift: <><path d="M10 27h44v31H10zm-4-9h52v12H6z"/><path d="M28 18h8v40h-8z" fill="#FFF6E5"/><path d="M32 18C8 18 16-2 26 7l6 11C56 18 48-2 38 7Z" fill="none"/></>,
  bell: <><path d="M13 44h38l-6-10V23q0-14-13-14T19 23v11Z"/><path d="M9 45h46v7H9z"/><circle cx="32" cy="55" r="5"/><path d="M29 8V4h6v4M26 20q-4 5-4 12" fill="none" stroke="#FFF6E5"/></>,
  star: <><path d="m32 4 8 18 20 2-15 14 4 21-17-11-18 11 4-21L3 24l21-2Z"/><path d="m32 17 4 12 13 1-10 8 2 12-9-6-10 6 3-12-10-8 13-1Z" fill="none" stroke="#FFF6E5"/></>,
  gingerbread: <><path d="M24 22a11 11 0 1 1 16 0l14 5q8 7-1 12l-10-4 8 17q4 12-8 9L32 45 21 61q-12 3-8-9l8-17-10 4q-9-5-1-12Z"/><path d="M26 14h1m10 0h1m-12 5q6 5 12 0m-6 10v3m0 5v3m-14 9 5 3m18 0 5-3" stroke="#FFF6E5"/></>,
  stocking: <><path d="M22 12h28v25q0 10-11 16L19 61Q3 62 7 48l15-10Z"/><path d="M18 5h36v12H18zM8 47q12-2 14 12m18-34h10v12H40z" fill="#FFF6E5"/></>,
  candle: <><path d="M23 26h18v30H23z"/><path d="M32 23C14 18 31 7 32 3c0 8 18 18 0 20Z"/><path d="M14 57h36v5H14zM28 27v11m8-11v6" stroke="#FFF6E5"/></>,
};
export function TeamIcon({ icon, colour = 'gold', ...props }: SVGProps<SVGSVGElement> & { icon: TeamIconKey; colour?: TeamColourKey }) {
  return <svg viewBox="0 0 64 64" fill="currentColor" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: TEAM_COLOURS[colour] }} aria-hidden="true" {...props}>{icons[icon]}</svg>;
}
const categoryArt: Record<ProductCategory, ReactNode> = {
  household: <><path d="m24 48 56-30 56 30v65H24Z"/><path d="M63 113V70h34v43M42 57h12m52 0h12"/></>,
  grocery: <><path d="M34 54h92l-10 62H44ZM53 55q0-37 27-37t27 37"/><path d="M65 72v28m30-28v28"/></>,
  christmas_decor: <><path d="m80 12 25 35H94l31 34h-16l26 32H25l26-32H35l31-34H55Z"/><circle cx="75" cy="64" r="4"/><circle cx="91" cy="95" r="4"/></>,
  kitchen_appliance: <><path d="M44 32h62l-7 59H51ZM45 92h63l8 25H37ZM108 40h16v34h-20"/><circle cx="77" cy="104" r="4"/></>,
  electronics: <><rect x="20" y="25" width="120" height="70" rx="6"/><path d="M80 95v19m-30 0h60M33 40h45"/></>,
  luxury_home: <><path d="m55 21-16 46h82L105 21ZM80 67v46m-29 0h58"/><path d="M63 22v42m34-42v42"/></>,
  novelty: <><path d="m80 17 14 28 31 5-22 22 5 31-28-15-28 15 5-31-22-22 31-5Z"/><path d="m27 17 5 7m101-7-5 7M20 100l9-3m102 0 9 3"/></>,
  surprisingly_expensive: <><path d="m27 49 22-28h62l22 28-53 65ZM27 49h106M49 21l13 28 18 65 18-65 13-28M62 49l18-28 18 28"/></>,
  pet: <><path d="M58 67q22-24 44 0l16 23q5 30-38 17-43 13-38-17Z"/><ellipse cx="40" cy="51" rx="10" ry="15"/><ellipse cx="64" cy="30" rx="10" ry="15"/><ellipse cx="96" cy="30" rx="10" ry="15"/><ellipse cx="120" cy="51" rx="10" ry="15"/></>,
  personal_care: <><rect x="49" y="45" width="62" height="72" rx="12"/><path d="M70 45V27h20v18M70 27V16h45v12M63 73h34m-34 18h34"/></>,
  cars: <path d="M30 65l13-28q2-5 9-5h56q7 0 9 5l13 28m-106 6q0-9 10-9h92q10 0 10 9v26H24ZM34 97v12h17V97m58 0v12h17V97M36 77h13m62 0h13M66 84h28"/>,
  golf: <><ellipse cx="83" cy="98" rx="50" ry="18"/><path d="M78 97V21l43 16-43 16M67 97h22"/><circle cx="44" cy="66" r="12"/></>,
  clothing: <path d="m61 24-23 9-18 29 22 13 9-14v53h58V61l9 14 22-13-18-29-23-9q-19 31-38 0Zm-10 79h58M32 57l15 9m66 0 15-9"/>,
  party_supplies: <><path d="m49 112 26-85 43 85Z"/><path d="m62 73 33 13m-27-35 16 6m-7-42 2-9m39 21 10-8m-83 8-10-8"/><circle cx="123" cy="60" r="5"/></>,
};
export function CategoryIllustration({ category, ...props }: SVGProps<SVGSVGElement> & { category: ProductCategory }) {
  return <svg viewBox="0 0 160 140" role="img" aria-label={`${category.replaceAll('_', ' ')} illustration`} {...props}><rect width="160" height="140" rx="18" fill="#102E24"/><circle cx="80" cy="70" r="58" fill="#173E30"/><g fill="none" stroke="#D4AF37" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round">{categoryArt[category]}</g></svg>;
}
