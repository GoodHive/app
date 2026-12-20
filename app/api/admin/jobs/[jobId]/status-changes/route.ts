import { NextRequest, NextResponse } from "next/server";

import { requireAdminAuth } from "@/app/lib/admin-auth";
import sql from "@/lib/db";

export const revalidate = 0;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Status-change history for one job (admin job page "Status History").
// Rows come from goodhive.job_status_changes, written by
// lib/jobs/status-changes.ts on every lifecycle transition. The log has
// no FK to job_offers, so history survives job deletion.
export async function GET(
  request: NextRequest,
  { params }: { params: { jobId: string } },
) {
  try {
    const authError = requireAdminAuth(request);
    if (authError) return authError;

    const { jobId } = params;
    if (!UUID_PATTERN.test(jobId)) {
      return NextResponse.json(
        { success: false, error: "Invalid job id" },
        { status: 400 },
      );
    }
    const changes = await sql`
      SELECT
        id, job_id, job_title, company_name, from_status, to_status,
        actor_user_id, actor_role, note, created_at
      FROM goodhive.job_status_changes
      WHERE job_id = ${jobId}::uuid
      ORDER BY created_at DESC
      LIMIT 200
    `;

    return NextResponse.json(
      { success: true, data: changes },
      { status: 200 },
    );
  } catch (error) {
    console.error("Failed to fetch job status changes:", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch job status changes" },
      { status: 500 },
    );
  }
}
