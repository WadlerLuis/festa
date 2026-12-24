import { Radar, ShieldPlus, Shuffle, Siren } from 'lucide-react';
import { ROLES } from '../lib/format.js';

const ICON = { SURVIVOR: Shuffle, MEDIC: ShieldPlus, DETECTIVE: Radar, SABOTEUR: Siren };

export function RoleIcon({ role, className = 'size-6' }) {
  const Icon = ICON[role];
  return <Icon className={className} strokeWidth={1.75} aria-hidden />;
}

/** Os quatro papéis e o poder de cada um. */
export function RoleList() {
  return (
    <dl className="space-y-4">
      {Object.entries(ROLES).map(([key, r]) => (
        <div key={key} className="grid grid-cols-[auto_1fr] gap-x-3">
          <span className="row-span-2 grid size-11 place-items-center rounded-xl bg-raised text-amber">
            <RoleIcon role={key} />
          </span>
          <dt className="font-semibold">
            {r.name} <span className="font-normal text-amber">{r.power}</span>
          </dt>
          <dd className="text-sm text-muted">{r.text}</dd>
        </div>
      ))}
    </dl>
  );
}
