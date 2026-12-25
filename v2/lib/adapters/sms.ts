// SMS adapter — DRAFT-ONLY. Port of v2's SmsProvider interface (`send`
// -> `{ delivered, note }`). No texting service is connected (texts cost
// money per message), so every client text stays a draft the user sends
// from their own phone. `sendClientUpdate` only marks a draft `sent`
// when `delivered` is true — so today it NEVER marks sent. Nothing is
// silently faked as sent.
//
// Real texting is Stage 4, one provider at a time, with Rob's approval.

export interface SmsProvider {
  name: string;
  send(args: { toPhone: string; message: string }): Promise<{
    delivered: boolean;
    note: string;
  }>;
}

export const draftSms: SmsProvider = {
  name: "draft_only",
  async send() {
    return {
      delivered: false,
      note: "No texting service is connected yet — this stays a draft you can copy or open in your Messages app.",
    };
  },
};

export const smsAdapter = draftSms;

/** Human label for Setup's Connected services rows (never the raw name). */
export const SMS_HUMAN_LABEL = "Drafts only";
