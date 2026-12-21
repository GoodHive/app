import { NextRequest, NextResponse } from "next/server";

import { getSessionUser } from "@/lib/auth/sessionUtils";
import sql from "@/lib/db";
import { handleJobStatusChange } from "@/lib/jobs/status-changes";

export async function POST(
  _request: NextRequest,
  { params }: { params: { jobId: string } },
) {
  try {
    const sessionUser = await getSessionUser();
    if (!sessionUser?.user_id) {
      return NextResponse.json(
        { success: false, error: "Unauthorized" },
        { status: 401 },
      );
    }

    const { jobId } = params;

    const jobRows = await sql<{
      id: string;
      title: string | null;
      company_name: string | null;
      payment_token_address: string | null;
      review_status: string | null;
      user_id: string;
    }[]>`
      SELECT id, user_id, title, company_name, review_status, payment_token_address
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

    if (job.user_id !== sessionUser.user_id) {
      return NextResponse.json(
        { success: false, error: "Forbidden" },
        { status: 403 },
      );
    }

    // Already active: treat as success so a retry after a failed response
    // (funds already in escrow) doesn't surface as an error.
    if (job.review_status === "active") {
      return NextResponse.json(
        { success: true, data: { jobId, reviewStatus: "active" } },
        { status: 200 },
      );
    }

    if (job.review_status !== "approved") {
      return NextResponse.json(
        { success: false, error: "Job must be in approved state to activate" },
        { status: 409 },
      );
    }

    if (!job.payment_token_address) {
      return NextResponse.json(
        {
          success: false,
          error: "Job must be published to the blockchain before activating. Please complete step 1 first.",
        },
        { status: 409 },
      );
    }

    await sql`
      UPDATE goodhive.job_offers
      SET
        review_status = 'active',
        published = true,
        posted_at = COALESCE(posted_at, NOW())
      WHERE id = ${jobId}::uuid
    `;

    // Company email, falling back to the account email when the profile has none.
    const [owner] = await sql<{ email: string | null }[]>`
      SELECT COALESCE(NULLIF(TRIM(c.email), ''), NULLIF(TRIM(u.email), '')) AS email
      FROM goodhive.users u
      LEFT JOIN goodhive.companies c ON c.user_id = u.userid
      WHERE u.userid = ${job.user_id}::uuid
      LIMIT 1
    `.catch(() => []);

    await handleJobStatusChange(
      {
        jobId,
        jobTitle: job.title,
        companyName: job.company_name,
        fromStatus: job.review_status,
        toStatus: "active",
        actorUserId: sessionUser.user_id,
        actorRole: "company",
      },
      {
        adminEmail: true,
        notifyClient: true,
        clientUserId: job.user_id,
        clientEmail: owner?.email ?? null,
      },
    );

    return NextResponse.json(
      { success: true, data: { jobId, reviewStatus: "active" } },
      { status: 200 },
    );
  } catch (error) {
    console.error("Failed to activate job:", error);
    return NextResponse.json(
      { success: false, error: "Failed to activate job" },
      { status: 500 },
    );
  }
}
