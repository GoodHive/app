import { NextRequest, NextResponse } from "next/server";

import { verifyAdminToken } from "@/app/lib/admin-auth";
import { logAdminAction } from "@/app/lib/admin-audit";
import sql from "@/lib/db";
import { resolveJobReviewStatus } from "@/lib/jobs/review";
import { handleJobStatusChange } from "@/lib/jobs/status-changes";

// Admin marks a job as filled (hired) — e.g. the client hired through
// GoodHive but never updated the listing. Applicants and the company are
// notified; the transition lands in the status-history log.
export async function POST(
  request: NextRequest,
  { params }: { params: { jobId: string } },
) {
  try {
    const admin = verifyAdminToken(request);
    if (!admin) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const { jobId } = params;
    const jobRows = await sql<{
      company_name: string | null;
      published: boolean | null;
      review_status: string | null;
      title: string | null;
      user_id: string;
    }[]>`
      SELECT user_id, title, company_name, review_status, published
      FROM goodhive.job_offers
      WHERE id = ${jobId}::uuid
      LIMIT 1
    `;

    const job = jobRows[0];
    if (!job) {
      return NextResponse.json(
        { success: false, error: "Job not found" },
        { status: 404 },
      );
    }

    const currentStatus = resolveJobReviewStatus(job.review_status, job.published);
    if (currentStatus === "hired") {
      return NextResponse.json(
        { success: false, error: "Job is already marked as filled" },
        { status: 409 },
      );
    }
    if (
      currentStatus !== "active" &&
      currentStatus !== "approved" &&
      currentStatus !== "closed"
    ) {
      return NextResponse.json(
        { success: false, error: "Only a live or closed job can be marked as filled" },
        { status: 409 },
      );
    }

    await sql`
      UPDATE goodhive.job_offers
      SET review_status = 'hired', published = false
      WHERE id = ${jobId}::uuid
    `;

    await logAdminAction({ action: "job.hired", targetType: "job", targetId: jobId });

    const [clientRows] = await sql<{ email: string | null }[]>`
      SELECT COALESCE(NULLIF(TRIM(c.email), ''), NULLIF(TRIM(u.email), '')) AS email
      FROM goodhive.users u
      LEFT JOIN goodhive.companies c ON c.user_id = u.userid
      WHERE u.userid = ${job.user_id}::uuid
      LIMIT 1
    `.catch(() => [null]);

    await handleJobStatusChange(
      {
        jobId,
        jobTitle: job.title,
        companyName: job.company_name,
        fromStatus: currentStatus,
        toStatus: "hired",
        actorRole: "admin",
      },
      {
        notifyApplicants: true,
        notifyClient: true,
        clientUserId: job.user_id,
        clientEmail: clientRows?.email ?? null,
      },
    );

    return NextResponse.json({
      success: true,
      data: { jobId, status: "hired" },
    });
  } catch (error) {
    console.error("Failed to mark job as hired (admin):", error);
    return NextResponse.json(
      { success: false, error: "Failed to mark job as filled" },
      { status: 500 },
    );
  }
}
