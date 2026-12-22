import { useId, type SelectHTMLAttributes, type ReactNode } from 'react';
export function Select({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="show-field"><label htmlFor={id}>{label}</label><select {...props} id={id} tabIndex={0} className="host-select">{children}</select></div>;
}
