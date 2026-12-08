export type RecordScope = "all" | "mine" | "team";

type SearchableRecord = {
  name?: string | null;
  mobile?: string | null;
  address?: string | null;
  city?: string | null;
};

export function matchesRecordSearch(record: SearchableRecord, search: string) {
  const query = search.trim().toLowerCase().replace(/\s+/g, " ");
  if (!query) return true;

  const text = [record.name, record.mobile, record.address, record.city]
    .filter(Boolean).join(" ").toLowerCase().replace(/\s+/g, " ");
  if (text.includes(query)) return true;

  // Match phone numbers even when a pasted number contains spaces or dashes.
  const digits = query.replace(/\D/g, "");
  return digits.length >= 3 && /^[+\d\s().-]+$/.test(query)
    && (record.mobile || "").replace(/\D/g, "").includes(digits);
}

export function matchesRecordScope(
  record: { created_by?: string | null; secondary_owner_id?: string | null },
  scope: RecordScope,
  userId?: string,
) {
  if (scope === "all") return true;
  const isMine = !!userId && (record.created_by === userId || record.secondary_owner_id === userId);
  return scope === "mine" ? isMine : !isMine;
}
