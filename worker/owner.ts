import profile from "../site/data/generated/profile.json" with { type: "json" };

export type Mail = {
  subject: string;
  text: string;
  /** Who gets the owner's reply. Left out of the site's own notices. */
  reply?: string;
};
export interface OwnerMail {
  send(mail: Mail): Promise<void>;
}
export interface MailBindings {
  /** Cloudflare's send_email binding, which delivers only to the account's own confirmed addresses. */
  MAIL?: {
    send(mail: {
      from: string;
      to: string;
      subject: string;
      text: string;
      replyTo?: string;
    }): Promise<unknown>;
  };
  // A secret of the deployed Worker: this repository is public.
  OWNER_ADDRESS?: string;
}

/** The one way to the owner's inbox. Every mail of the site leaves through here, to one address. */
export function ownerMail({ MAIL: mail, OWNER_ADDRESS: to }: MailBindings): OwnerMail | undefined {
  if (!mail || !to) return;
  return {
    async send({ subject, text, reply }) {
      await mail.send({ from: profile.email, to, subject, text, ...(reply && { replyTo: reply }) });
    },
  };
}
