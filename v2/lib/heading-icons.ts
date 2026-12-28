// Heading icons (Rob, Dec 28, 2026): the slanted gold line beside
// headings is gone. Each heading gets a small matching tool/item
// icon instead — briefcase for Jobs, people for Customers, and so
// on. Same small size everywhere; never a big hammer on everything.
export type HeadingIconName =
  | "briefcase" | "users" | "calculator" | "money" | "tag" | "gear"
  | "help" | "shield" | "trash" | "camera" | "note" | "receipt"
  | "calendar" | "clock" | "wrench" | "list" | "download" | "logout"
  | "key" | "bell" | "sync" | "check" | "send" | "eye" | "file";

const RULES: [RegExp, HeadingIconName][] = [
  [/quick estimate|estimate|lines/i, "calculator"],
  [/photo/i, "camera"],
  [/invoice|payment|refund|money|ledger|unpaid|job value|cost/i, "money"],
  [/customer|crew|team|who are you|business is already/i, "users"],
  [/price/i, "tag"],
  [/setup|settings|features|advisor settings/i, "gear"],
  [/help|support|what happens|watches for/i, "help"],
  [/admin|platform|audit|system logs|totals/i, "shield"],
  [/delete|archive/i, "trash"],
  [/note|talk it through|history/i, "note"],
  [/schedule|details/i, "calendar"],
  [/follow-up/i, "clock"],
  [/download|data/i, "download"],
  [/sign out/i, "logout"],
  [/invite code|account/i, "key"],
  [/alert/i, "bell"],
  [/sync/i, "sync"],
  [/send|text the customer/i, "send"],
  [/what you see|review/i, "eye"],
  [/job|pipeline|stage|actions|status/i, "briefcase"],
  [/version|how things work|next steps|set up/i, "check"],
];

export function headingIconForTitle(title: string): HeadingIconName {
  for (const [pattern, icon] of RULES) {
    if (pattern.test(title)) return icon;
  }
  return "file";
}
