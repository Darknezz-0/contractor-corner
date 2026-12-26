export function customerDeleteBlockedMessage(jobCount: number): string {
  return `Can't delete this customer — they have ${jobCount} job${jobCount === 1 ? "" : "s"} on file. Delete or archive those jobs first, then delete the customer.`;
}
