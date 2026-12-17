import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { getSessionUser } from "@/lib/auth/sessionUtils";
import { resolveJobReviewStatus } from "@/lib/jobs/review";
import { handleJobStatusChange } from "@/lib/jobs/status-changes";

// Company marks its job as filled (hired) — distinct from closing it.
// The job stays visible publicly with a "Filled" badge and stops taking
// applications (published = false), same as close.
export async function POST(
  _request: NextRequest,
  { params }: { params: { jobId: string } },
) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser?.user_id) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const { jobId } = params;

    const jobRows = await sql<{ user_id: string; title: string | null; company_name: string | null; review_status: string | null; published: boolean | null }[]>`
      SELECT user_id, title, company_name, review_status, published
      FROM goodhive.job_offers
      WHERE id = ${jobId}::uuid
      LIMIT 1
    `;

    const job = jobRows[0];
    if (!job) {
      return NextResponse.json({ success: false, error: "Job not found" }, { status: 404 });
    }

    if (job.user_id !== sessionUser.user_id) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const currentStatus = resolveJobReviewStatus(job.review_status, job.published);
    if (currentStatus === "hired") {
      return NextResponse.json({ success: false, error: "Job is already marked as filled" }, { status: 409 });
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

    // Log the transition and tell the admin + every applicant the role
    // has been filled.
    await handleJobStatusChange(
      {
        jobId,
        jobTitle: job.title,
        companyName: job.company_name,
        fromStatus: currentStatus,
        toStatus: "hired",
        actorUserId: sessionUser.user_id,
        actorRole: "company",
      },
      { adminEmail: true, notifyApplicants: true },
    );

    return NextResponse.json({ success: true, data: { jobId, status: "hired" } });
  } catch (error) {
    console.error("Failed to mark job as hired:", error);
    return NextResponse.json({ success: false, error: "Failed to mark job as filled" }, { status: 500 });
  }
}
