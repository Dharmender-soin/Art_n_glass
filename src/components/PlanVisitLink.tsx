import { Link } from "react-router-dom";
import { CalendarCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";

export function PlanVisitLink({ kind, id }: { kind: "client" | "partner"; id: string }) {
  const { role } = useAuth();
  if (!["admin", "md", "manager", "tl", "executive"].includes(role || "")) return null;
  const params = new URLSearchParams({ visit_with_type: kind, [`${kind}_id`]: id });
  return (
    <Button asChild size="sm" variant="outline">
      <Link to={`/visits?${params}`} onClick={event => event.stopPropagation()}>
        <CalendarCheck className="mr-1 h-4 w-4" />Plan Visit
      </Link>
    </Button>
  );
}
