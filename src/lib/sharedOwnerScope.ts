import { supabase } from '@/integrations/supabase/client';
import { fetchAllRows } from './fetchAllRows';

export async function getTeamOwnerIds(userId: string, role: string | null, showroomIds: string[]) {
  let query = supabase.from('user_roles').select('user_id');
  if (role === 'tl') query = query.eq('reports_to', userId).eq('role', 'executive');
  else if (role === 'manager' && showroomIds.length) query = query.in('showroom_id', showroomIds);
  else return null;

  const rows = await fetchAllRows<{ user_id: string }>((from, to) =>
    query.order('user_id').range(from, to));
  return [...new Set([userId, ...rows.map(row => row.user_id)])];
}

export async function sharedOwnerFilter(creatorIds: string[], userId: string, includePartnerClients = false) {
  const ownerIds = [...new Set([...creatorIds, userId])];
  const clauses = [`created_by.in.(${ownerIds.join(',')})`, `secondary_owner_id.eq.${userId}`];
  if (includePartnerClients) {
    const partners = await fetchAllRows<{id:string}>((from,to) => supabase.from('partners').select('id')
      .or(`created_by.in.(${ownerIds.join(',')}),secondary_owner_id.eq.${userId}`).order('id').range(from,to) as any);
    if (partners.length) clauses.push(`partner_id.in.(${partners.map(partner => partner.id).join(',')})`);
  }
  return clauses.join(',');
}
