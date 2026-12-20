import * as React from "react";

import { EmailTemplateProps } from "@/interfaces/email-template";

// Tells a company that the GoodHive team changed or removed something of
// theirs. Wording arrives via `message`, the changed items via `details`;
// see lib/email/admin-changes.ts.
export const AdminChangeTemplate: React.FC<Readonly<EmailTemplateProps>> = (
  props,
) => {
  const name = props.name || "there";
  const details = props.details ?? [];

  return (
    <div>
      <p>Hi {name},</p>
      <p>{props.message}</p>
      {details.length > 0 ? (
        <ul>
          {details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      ) : null}
      {props.jobLink ? (
        <p>
          View it here:{" "}
          <a
            href={props.jobLink}
            style={{
              color: "#FFC905",
              textDecoration: "none",
              fontWeight: "bold",
            }}
          >
            {props.jobLink}
          </a>
        </p>
      ) : null}
      <p>If this looks wrong, reply to this email and we will look into it.</p>
      <br />
      <p>GoodHive Team</p>
    </div>
  );
};

export default AdminChangeTemplate;
