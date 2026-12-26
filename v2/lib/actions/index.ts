// Server action index — the contract the frontend worker (3b) codes
// against. Every action is a `use server` function in its own module;
// this file only re-exports them. Import actions from "@/lib/actions"
// (or the specific module) in Server Components and client components.
//
// v2 parity: all 43 v2 actions are here under the same names. New
// actions added by the standalone are marked NEW.
// See v2/BACKEND.md for the full contract (inputs/outputs per action).

export {
  getSession,
  createAccount,
  createBusiness,
  joinBusiness,
  claimBusiness,
} from "./session";
export { signUp, signIn, signOut } from "./auth";
export {
  getState,
  updateWorkspace,
  regenerateInviteCode,
  setMemberRole,
  removeMember,
} from "./state";
export { listCustomers, saveCustomer, deleteCustomer } from "./customers";
export {
  listJobs,
  getJob,
  saveJob,
  changeJobStatus,
  archiveJob,
  restoreJob,
  deleteJob,
  duplicateJob, // NEW
} from "./jobs";
export {
  saveLineItem,
  deleteLineItem,
  addCost,
  deleteCost,
  addVoiceNote,
  addPhoto,
  deletePhoto,
  addLineItemFromPriceBook,
  resetEstimate, // NEW
} from "./items";
export {
  issueEstimate,
  createInvoice,
  updateInvoiceStatus,
  recordPayment,
  recordRefund,
  exportData,
} from "./money";
export {
  draftClientUpdate,
  sendClientUpdate,
  markUpdateSent,
  deleteClientUpdate,
} from "./texts";
export { getPriceBook, createPriceBookVersion } from "./prices";
export {
  pushCaptures,
  getSyncStatus,
  listSyncConflicts, // NEW — sync conflict surface (ARCHITECTURE.md §7.1)
  resolveSyncConflict, // NEW
} from "./sync";
export { getDashboard } from "./dashboard";
export {
  getAdvisorPreferences, // Advisor preferences
  saveAdvisorBusinessPreferences, // NEW
  saveAdvisorAccountPreferences, // NEW
  saveAdvisorQuestionnaire, // NEW
  answerAdvisorAlert, // NEW
  listAdvisorAlerts, // NEW
  getAdvisorUsage, // NEW — monthly ceiling readout (2026-11-27 fix)
} from "./advisor";
export {
  getBillingStatus, // NEW — contractor subscription (test mode)
  startSubscriptionCheckout, // NEW
  openBillingPortal, // NEW
} from "./billing";
export { deleteAccount } from "./account";
