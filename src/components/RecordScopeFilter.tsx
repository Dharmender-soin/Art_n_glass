import type { RecordScope } from "@/lib/recordSearch";

export function RecordScopeFilter({ value, onChange }: {
  value: RecordScope;
  onChange: (value: RecordScope) => void;
}) {
  return (
    <select
      aria-label="Record ownership"
      className="h-10 rounded-md border border-input bg-background px-3 text-sm shrink-0"
      value={value}
      onChange={event => onChange(event.target.value as RecordScope)}
    >
      <option value="all">All Records</option>
      <option value="mine">My Records</option>
      <option value="team">Team Records</option>
    </select>
  );
}
