import type { Metadata } from "next";
import { PricingPage } from "@/components/landing";

export const metadata: Metadata = {
  title: "Pricing — FieldNDesk",
  description:
    "FieldNDesk pricing: free for 4 jobs a month, paid $49.99/month or $499/year with unlimited field seats. Optional two-month free trial, no card needed.",
};

export default function Page() {
  return <PricingPage />;
}
