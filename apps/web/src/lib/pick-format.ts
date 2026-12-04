/** How picks read on the bet slip and on tickets: the same lines in both places. */

const TZ = 'Africa/Harare';

/** 31/10/2026 22:00 (Harare time). */
export const kickoff = (iso: string) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};

/** 1 Nov, 17:58 (Harare time). */
export const shortWhen = (iso: string) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.day} ${p.month}, ${p.hour}:${p.minute}`;
};

export interface PickText {
  marketKey?: string;
  label?: string;
  marketName: string;
  selectionName: string;
}

/** "FT 1X2 - 1", "Double Chance - 1X", "Under/Over - over 1.5", "GG/NG - GG"; other markets "Market - pick". */
export function betLine(l: PickText): string {
  const k = l.marketKey ?? '';
  const lab = l.label ?? '';
  if (k === '1x2' && lab) return `FT 1X2 - ${lab}`;
  if (k === 'double_chance' && lab) return `Double Chance - ${lab}`;
  const ou = /^over_under_(\d+)_(\d+)$/.exec(k);
  if (ou && lab) return `Under/Over - ${lab.toLowerCase()} ${ou[1]}.${ou[2]}`;
  if (k === 'btts' && lab) return `GG/NG - ${lab === 'Yes' ? 'GG' : 'NG'}`;
  return `${l.marketName} - ${l.selectionName}`;
}

/** One short part of a COMBINED pick: "1X", "Under 2.5", "GG". */
function comboPart(l: PickText): string {
  const k = l.marketKey ?? '';
  const lab = l.label ?? '';
  const ou = /^over_under_(\d+)_(\d+)$/.exec(k);
  if (ou && lab) return `${lab} ${ou[1]}.${ou[2]}`;
  if (k === 'btts' && lab) return lab === 'Yes' ? 'GG' : 'NG';
  if ((k === '1x2' || k === 'double_chance') && lab) return lab;
  return l.selectionName;
}

/** "COMBINED - 1X + Under 2.5" */
export const comboLine = (legs: PickText[]) => `COMBINED - ${legs.map(comboPart).join(' + ')}`;

/** "Toulouse - Lyon" from "Toulouse vs Lyon". */
export const teamsLine = (eventName: string) => eventName.replace(' vs ', ' - ');
