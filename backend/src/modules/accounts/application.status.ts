import type { Tx } from '../../database/prisma';

export async function recordAppStatus(
  tx: Tx,
  type: 'ACCOUNT' | 'LOAN',
  applicationId: number,
  from: string | null,
  to: string,
  changedBy: number | null,
  comments?: string,
) {
  await tx.application_status_history.create({
    data: { application_type: type, application_id: applicationId, from_status: from, to_status: to, changed_by: changedBy, comments: comments?.slice(0, 500) },
  });
}
