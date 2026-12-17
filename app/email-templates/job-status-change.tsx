import * as React from "react";

import { EmailTemplateProps } from "@/interfaces/email-template";

// Generic job status-change email (admin alerts, applicant job-closed
// notices, client job-deleted notice). The specific wording arrives via
// the `message` prop; see lib/email/job-status.ts.
export const JobStatusChangeTemplate: React.FC<
  Readonly<EmailTemplateProps>
> = (props) => {
  const name = props.name || "there";
  const jobTitle = props.jobTitle || "Untitled job";
  const message = props.message || "";
  const jobLink = props.jobLink;

  return (
    <div>
      <p>Hi {name},</p>
      <p>{message}</p>
      <p>
        <strong>Job title:</strong> {jobTitle}
      </p>
      {props.companyName ? (
        <p>
          <strong>Company:</strong> {props.companyName}
        </p>
      ) : null}
      {jobLink ? (
        <p>
          View it here:{" "}
          <a
            href={jobLink}
            style={{
              color: "#FFC905",
              textDecoration: "none",
              fontWeight: "bold",
            }}
          >
            {jobLink}
          </a>
        </p>
      ) : null}
      <br />
      <p>GoodHive System</p>
    </div>
  );
};

export default JobStatusChangeTemplate;
